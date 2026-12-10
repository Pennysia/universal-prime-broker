import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CandleQuery, FillToPrice } from "@upb/coingecko/types";
import { raw, unixMs, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createLegPricer, minuteOnly, reviewedPools } from "./price";
import { addressOf, SOL, signatureOf, USDC, WALLET } from "./testing";
import { fakeCoinGecko, midKey, pool } from "./testing-cg";

const NOON = Date.UTC(2026, 11, 10, 12, 0, 0);
const FILL_AT = unixMs(NOON + 20_000);
const POOL_A = addressOf(41);

const fill = (n: number, at = FILL_AT): FillToPrice => ({
  signature: signatureOf(n),
  wallet: wallet(WALLET),
  blockTime: at,
  sell: { mint: SOL, raw: raw(1_000_000_000n), decimals: 9 },
  buy: { mint: USDC, raw: raw(150_000_000n), decimals: 6 },
  accountKeys: [POOL_A],
});

type Fail = (q: CandleQuery) => {
  reason: "plan_error" | "budget" | "not_found";
  retryAt: null | ReturnType<typeof unixMs>;
} | null;

function setup(plan: "keyless" | "analyst" = "keyless", failCandles?: Fail, poolsFail = false) {
  const clock = fixedClock(NOON + 60 * 60_000);
  const cg = fakeCoinGecko({
    clock,
    plan,
    pools: poolsFail ? {} : { [SOL]: [pool(POOL_A, SOL, USDC)], [USDC]: [pool(POOL_A, SOL, USDC)] },
    mids: { [midKey(POOL_A, "token", SOL)]: 150, [midKey(POOL_A, "usd", USDC)]: 1 },
    ...(failCandles === undefined ? {} : { failCandles }),
  });
  const pricer = createLegPricer({
    coingecko: cg,
    profile: PLAN_PROFILES[plan],
    clock,
    pinnedPools: new Map(),
  });
  return { clock, cg, pricer };
}

describe("createLegPricer", () => {
  it("prices a fill from the pool it touched, with method, age and band", async () => {
    const { pricer } = setup();
    const got = await pricer.price(fill(1), []);
    expect(got.kind).toBe("priced");
    if (got.kind !== "priced") return;
    const ref = got.result.reference;
    expect(ref?.evidence).toMatchObject({ method: "pair_1m", pools: [POOL_A], tokenParam: [SOL] });
    expect(ref?.price.value).toMatchObject({ base: SOL, quote: USDC, value: 150n * 10n ** 18n });
    expect(ref?.ageUpperS).toBeGreaterThan(0);
    expect(ref?.ageUpperS).toBeLessThanOrEqual(180);
    expect(ref?.bandCentiBps).toBeGreaterThan(0n);
    expect(ref?.buyUsd?.value).toMatchObject({ base: USDC, quote: "usd" });
  });

  it("a plan error on candles stops the job; it never becomes no_candle", async () => {
    const { pricer } = setup("keyless", () => ({ reason: "plan_error", retryAt: null }));
    expect(await pricer.price(fill(1), [])).toEqual({ kind: "plan_error" });
  });

  it("a minute-candle plan error never downgrades the job", async () => {
    const minutes: Fail = (q) =>
      q.timeframe === "minute" ? { reason: "plan_error", retryAt: null } : null;
    const { pricer } = setup("keyless", minutes);
    expect(await pricer.price(fill(1), [])).toEqual({ kind: "plan_error" });
    expect(pricer.downgraded()).toBe(false);
    expect(pricer.profile()).toBe(PLAN_PROFILES.keyless);
  });

  it("a plan error on the pools call stops the job too", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const cg = fakeCoinGecko({ clock, pools: {}, mids: {} });
    const pricer = createLegPricer({
      coingecko: {
        candles: cg.candles,
        tokenPools: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
      },
      profile: PLAN_PROFILES.keyless,
      clock,
    });
    expect(await pricer.price(fill(1), [])).toEqual({ kind: "plan_error" });
  });

  it("a missing candle is the row's own reason", async () => {
    const { pricer } = setup("keyless", () => ({ reason: "not_found", retryAt: null }));
    const got = await pricer.price(fill(1), []);
    expect(got).toMatchObject({ kind: "priced", result: { unpricedReason: "no_candle" } });
  });

  it("a second-candle plan error downgrades the whole job to minute candles", async () => {
    const seconds: Fail = (q) =>
      q.timeframe === "second" ? { reason: "plan_error", retryAt: null } : null;
    const { cg, pricer } = setup("analyst", seconds);
    const first = await pricer.price(fill(1), []);
    expect(first).toMatchObject({ kind: "priced" });
    if (first.kind === "priced") expect(first.result.reference?.evidence.method).toBe("pair_1m");
    expect(pricer.downgraded()).toBe(true);
    expect(pricer.profile().reportMethods).toEqual(["pair_1m", "usd_1m", "prior_trade"]);
    const before = cg.candleCalls.length;
    await pricer.price(fill(2), []);
    expect(cg.candleCalls.slice(before).every((q) => q.timeframe === "minute")).toBe(true);
  });

  it("waits for a near budget retry, and gives the row `budget` when it is far off", async () => {
    let retryAt = unixMs(0);
    const { clock, pricer } = setup("keyless", () => ({ reason: "budget", retryAt }));
    retryAt = unixMs(clock.now() + 14_000);
    expect(await pricer.price(fill(1), [])).toEqual({ kind: "wait", retryAt });
    retryAt = unixMs(clock.now() + 60 * 60_000);
    const far = await pricer.price(fill(1), []);
    expect(far).toMatchObject({ kind: "priced", result: { unpricedReason: "budget" } });
  });

  it("steps back before the wallet's own earlier swap", async () => {
    const { pricer } = setup();
    const own = [
      { signature: signatureOf(9), blockTime: unixMs(NOON - 30_000), mints: [SOL, USDC] },
    ];
    const got = await pricer.price(fill(1), own);
    if (got.kind !== "priced") throw new Error("expected a price");
    expect(got.result.reference?.evidence.steppedBackFrom).toBe(signatureOf(9));
  });
});

describe("prior_trade through the pricer", () => {
  const trade = (hash: string, ago: number, usdc: bigint) => ({
    txHash: hash,
    sender: addressOf(77),
    slot: 299_999_000n - BigInt(ago),
    at: unixMs(FILL_AT - ago * 1000),
    fromMint: SOL,
    toMint: USDC,
    fromAmount: 10n ** 18n,
    toAmount: usdc * 10n ** 18n,
    anomalous: false,
  });

  it("uses the client's pool trades when it has them, and skips the method when not", async () => {
    const { clock, cg } = setup("keyless", () => ({ reason: "not_found", retryAt: null }));
    const queries: string[] = [];
    const withTrades = {
      ...cg,
      poolTrades: async (query: { pool: string }) => {
        queries.push(query.pool);
        const trades = [trade("a", 90, 149n), trade("b", 30, 150n)];
        return {
          ok: true as const,
          value: { query, trades, truncated: false, fetchedAt: clock.now() },
        };
      },
    };
    const options = { profile: PLAN_PROFILES.keyless, clock, pinnedPools: new Map() };
    const priced = await createLegPricer({ ...options, coingecko: withTrades }).price(
      { ...fill(1), slot: 300_000_000n } as FillToPrice,
      [],
    );
    expect(priced.kind === "priced" && priced.result.reference?.evidence.method).toBe(
      "prior_trade",
    );
    expect(queries).toEqual([POOL_A]);
    const without = await createLegPricer({ ...options, coingecko: cg }).price(fill(1), []);
    expect(without.kind === "priced" && without.result.unpricedReason).toBe("no_candle");
  });
});

describe("plan helpers", () => {
  it("minuteOnly keeps the minute methods in order", () => {
    expect(minuteOnly(PLAN_PROFILES.analyst)).toMatchObject({
      secondCandles: false,
      reportMethods: ["pair_1m", "usd_1m", "prior_trade"],
    });
  });

  it("pins every reviewed token's reference pool", () => {
    expect(reviewedPools().get(SOL)).toBe("HWwd82pM8UbLybbBMfCnBKJNikThREAF8nHTh9Jp9g8c");
  });
});
