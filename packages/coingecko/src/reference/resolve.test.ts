import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice, PriceFillInput } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery, type LegKey } from "./plan-windows";
import { resolveReference } from "./resolve";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const WIF = mint("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
const SOL_USDC = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const JUP_SOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const BONK_SOL = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const WALLET = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);

const poolEntry = (address: string, base: Mint, quote: Mint) => ({
  attributes: { address, reserve_in_usd: "1000000" },
  relationships: {
    base_token: { data: { id: `solana_${base}` } },
    quote_token: { data: { id: `solana_${quote}` } },
    dex: { data: { id: "dex" } },
  },
});

/** Three closed candles before the fill and the candle containing it (never used). */
const candles = (token: Mint, other: Mint, mid: number) => ({
  data: {
    attributes: {
      ohlcv_list: [
        [NOON / 1000, mid, mid * 3, mid / 3, mid * 2, 1],
        [(NOON - MIN) / 1000, mid, mid * 1.002, mid * 0.999, mid * 1.001, 1],
        [(NOON - 2 * MIN) / 1000, mid, mid * 1.001, mid * 0.998, mid, 1],
        [(NOON - 3 * MIN) / 1000, mid, mid, mid, mid, 1],
      ],
    },
  },
  meta: { base: { address: token }, quote: { address: other } },
});

function routes(now: number, blockTime = FILL_AT) {
  const ohlcv = (pool: string, currency: "usd" | "token", token: Mint) =>
    routeOf(
      "demo",
      ohlcvRequest(fillQuery({ pool, timeframe: "minute", currency, token }, blockTime, now)),
    );
  const pools = (m: Mint) => routeOf("demo", poolsRequest(m));
  return {
    [pools(SOL)]: {
      json: { data: [poolEntry(SOL_USDC, SOL, USDC), poolEntry(JUP_SOL, JUP, SOL)] },
    },
    [pools(USDC)]: { json: { data: [poolEntry(SOL_USDC, SOL, USDC)] } },
    [pools(JUP)]: { json: { data: [poolEntry(JUP_SOL, JUP, SOL)] } },
    [pools(BONK)]: { json: { data: [poolEntry(BONK_SOL, BONK, SOL)] } },
    [pools(WIF)]: { status: 404, json: { errors: [{ status: "404" }] } },
    [ohlcv(SOL_USDC, "token", SOL)]: { json: candles(SOL, USDC, 150) },
    [ohlcv(SOL_USDC, "usd", USDC)]: { json: candles(USDC, SOL, 1.0002) },
    [ohlcv(JUP_SOL, "token", JUP)]: { json: candles(JUP, SOL, 0.004) },
    [ohlcv(JUP_SOL, "usd", SOL)]: { json: candles(SOL, JUP, 150) },
    [ohlcv(BONK_SOL, "usd", BONK)]: { json: candles(BONK, SOL, 0.00002) },
  };
}

const fill = (sell: Mint, buy: Mint, keys: string[] = [], blockTime = FILL_AT): FillToPrice => ({
  signature: `sig-${sell.slice(0, 4)}-${buy.slice(0, 4)}`,
  wallet: WALLET,
  blockTime,
  sell: { mint: sell, raw: raw(1_000_000_000n), decimals: 9 },
  buy: { mint: buy, raw: raw(1_000_000n), decimals: 6 },
  accountKeys: keys,
});

function setup(now = NOON + 60 * MIN, blockTime = FILL_AT) {
  const h = harness("demo", routes(now, blockTime));
  h.clock.set(now);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  const price = (f: FillToPrice, own: PriceFillInput["ownSwaps"] = []) =>
    resolveReference({ fill: f, ownSwaps: own, pinnedPools: new Map() }, deps);
  return { h, price };
}

const near = (value: bigint, target: number, tolerance: number) => {
  const v = Number(value) / 1e18;
  return Math.abs(v - target) / target <= tolerance;
};

describe("resolveReference end to end (demo, fixtureFetch)", () => {
  it("1. SOL→USDC: pair_1m on the pool in the swap, with buyUsd from the same pool", async () => {
    const { price } = setup();
    const got = await price(fill(SOL, USDC, [SOL_USDC]));
    expect(got.unpricedReason).toBeNull();
    const ref = got.reference;
    expect(ref?.evidence).toMatchObject({
      method: "pair_1m",
      pools: [SOL_USDC],
      tokenParam: [SOL],
      timeframe: "minute",
      lastCandleStart: NOON - MIN,
    });
    expect(ref?.price.value.base).toBe(SOL);
    expect(ref?.price.value.quote).toBe(USDC);
    expect(near(ref?.price.value.value ?? 0n, 150.15, 1e-12)).toBe(true);
    expect(ref?.price.source).toEqual({ id: "geckoterminal", endpoint: "GT pool OHLCV minute" });
    expect(ref?.ageUpperS).toBe(80);
    expect(ref?.bandCentiBps).toBeGreaterThan(0n);
    expect(ref?.buyUsd?.value.quote).toBe("usd");
  });

  it("2. BONK→USDC: no pair pool, usd_1m legs; USDC through SOL/USDC is within 1 % of $1", async () => {
    const { price } = setup();
    const got = await price(fill(BONK, USDC));
    const ref = got.reference;
    expect(ref?.evidence.method).toBe("usd_1m");
    expect(ref?.evidence.pools).toEqual([BONK_SOL, SOL_USDC]);
    expect(ref?.evidence.tokenParam).toEqual([BONK, USDC]);
    expect(ref?.buyUsd?.value.base).toBe(USDC);
    expect(near(ref?.buyUsd?.value.value ?? 0n, 1, 0.01)).toBe(true);
    expect(near(ref?.price.value.value ?? 0n, 0.00002002 / 1.0012002, 1e-6)).toBe(true);
  });

  it("3. JUP→SOL: pair on a pool where SOL is the quote side", async () => {
    const { price } = setup();
    const got = await price(fill(JUP, SOL));
    expect(got.reference?.evidence).toMatchObject({
      method: "pair_1m",
      pools: [JUP_SOL],
      tokenParam: [JUP],
    });
    expect(near(got.reference?.price.value.value ?? 0n, 0.004004, 1e-9)).toBe(true);
  });

  it("3b. JUP→SOL with no SOL USD candle in the pool: dollars derived from JUP's", async () => {
    const now = NOON + 60 * MIN;
    const key = (currency: "usd" | "token", token: Mint) =>
      routeOf(
        "demo",
        ohlcvRequest(
          fillQuery({ pool: JUP_SOL, timeframe: "minute", currency, token }, FILL_AT, now),
        ),
      );
    const answers = routes(now);
    delete answers[key("usd", SOL)];
    const h = harness("demo", { ...answers, [key("usd", JUP)]: { json: candles(JUP, SOL, 0.6) } });
    h.clock.set(now);
    const got = await resolveReference(
      { fill: fill(JUP, SOL), ownSwaps: [], pinnedPools: new Map() },
      {
        profile: h.profile,
        clock: h.clock,
        pools: createPoolsLoader(h.call, h.clock),
        candles: createCandleLoader(h.call, h.clock),
      },
    );
    expect(got.reference?.evidence.method).toBe("pair_1m");
    const usd = got.reference?.buyUsd;
    expect(usd?.value.base).toBe(SOL);
    expect(usd?.source.endpoint).toBe("GT pool OHLCV minute, derived from the sold token");
    // $0.6006 per JUP ÷ 0.004004 SOL per JUP = $150 per SOL.
    expect(near(usd?.value.value ?? 0n, 150, 1e-9)).toBe(true);
    expect(usd?.observedAt).toBe(NOON - MIN);
  });

  it("4. WIF→SOL: no pools for WIF → no_pool", async () => {
    const { price } = setup();
    expect(await price(fill(WIF, SOL))).toEqual({
      reference: null,
      unpricedReason: "no_pool",
      retryAt: null,
    });
  });

  it("5. a fresh fill is pending until its candles are final", async () => {
    const { price } = setup(NOON + 90_000);
    const got = await price(fill(SOL, USDC, [SOL_USDC]));
    expect(got).toEqual({
      reference: null,
      unpricedReason: "pending",
      retryAt: NOON + INDEX_LAG_MS,
    });
  });

  it("budget stops at once with retryAt and never tries another pool", async () => {
    const { h, price } = setup();
    h.budget.record("https://api.coingecko.com", { kind: "rate_limited", retryAfterMs: 30_000 });
    const got = await price(fill(SOL, USDC, [SOL_USDC]));
    expect(got).toEqual({
      reference: null,
      unpricedReason: "budget",
      retryAt: h.clock.now() + 30_000,
    });
    expect(h.calls).toHaveLength(0);
  });
});

type Row = [number, number, number, number, number, number];
/** A candle row: start, open, high, low, close, volume. */
const row = (start: number, low: number, high: number, close: number): Row => [
  start / 1000,
  close,
  high,
  low,
  close,
  1,
];
const series = (token: Mint, other: Mint, rows: Row[]) => ({
  data: { attributes: { ohlcv_list: rows } },
  meta: { base: { address: token }, quote: { address: other } },
});
const POOLS = {
  [SOL]: [poolEntry(SOL_USDC, SOL, USDC)],
  [USDC]: [poolEntry(SOL_USDC, SOL, USDC)],
  [BONK]: [poolEntry(BONK_SOL, BONK, SOL)],
} as Record<Mint, unknown[]>;

/** A harness with only the given OHLCV answers (keyed by pool, timeframe, currency, token). */
function custom(
  plan: "demo" | "analyst",
  ohlcv: { leg: LegKey; answer: { status?: number; json?: unknown } }[],
  poolAnswers: Record<string, { status?: number; json?: unknown }> = {},
) {
  const now = NOON + 60 * MIN;
  const table: Record<string, { status?: number; json?: unknown }> = {};
  for (const [m, data] of Object.entries(POOLS)) {
    table[routeOf(plan, poolsRequest(m as Mint))] = { json: { data } };
  }
  for (const [m, answer] of Object.entries(poolAnswers)) {
    table[routeOf(plan, poolsRequest(m as Mint))] = answer;
  }
  for (const { leg, answer } of ohlcv) {
    table[routeOf(plan, ohlcvRequest(fillQuery(leg, FILL_AT, now)))] = answer;
  }
  const h = harness(plan, table);
  h.clock.set(now);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  const price = (f: FillToPrice) =>
    resolveReference({ fill: f, ownSwaps: [], pinnedPools: new Map() }, deps);
  return { h, price };
}

const usdLeg = (pool: string, token: Mint): LegKey => ({
  pool,
  timeframe: "minute",
  currency: "usd",
  token,
});

describe("usd_* combines its two legs", () => {
  // BONK leg: close 2, range 1.98-2.02 → band 10,000 centi-bps. USDC leg: close 1, range
  // 0.98-1.02 → band 20,000. One leg's last closed candle starts at NOON − 2 min (age 140 s),
  // the other's at NOON − 1 min (age 80 s).
  const legs = (bonkLast: number, usdcLast: number) => [
    {
      leg: usdLeg(BONK_SOL, BONK),
      answer: {
        json: series(BONK, SOL, [
          row(bonkLast, 1.98, 2.02, 2),
          row(bonkLast - MIN, 2, 2, 2),
          row(bonkLast - 2 * MIN, 2, 2, 2),
        ]),
      },
    },
    {
      leg: usdLeg(SOL_USDC, USDC),
      answer: {
        json: series(USDC, SOL, [
          row(usdcLast, 0.98, 1.02, 1),
          row(usdcLast - MIN, 1, 1, 1),
          row(usdcLast - 2 * MIN, 1, 1, 1),
        ]),
      },
    },
  ];

  it("adds the bands, takes the older age and dates the price by the older candle", async () => {
    for (const [bonkLast, usdcLast] of [
      [NOON - 2 * MIN, NOON - MIN],
      [NOON - MIN, NOON - 2 * MIN],
    ] as const) {
      const { price } = custom("demo", legs(bonkLast, usdcLast));
      const ref = (await price(fill(BONK, USDC))).reference;
      expect(ref?.evidence.method).toBe("usd_1m");
      expect(ref?.bandCentiBps).toBe(30_000n);
      expect(ref?.ageUpperS).toBe(140);
      expect(ref?.evidence.lastCandleStart).toBe(NOON - 2 * MIN);
      expect(ref?.price.observedAt).toBe(NOON - 2 * MIN);
      expect(near(ref?.price.value.value ?? 0n, 2, 1e-12)).toBe(true);
    }
  });
});

describe("resolver fallbacks", () => {
  const minuteCandles = (token: Mint, other: Mint, mid: number) =>
    series(token, other, [
      row(NOON - MIN, mid * 0.999, mid * 1.001, mid),
      row(NOON - 2 * MIN, mid, mid, mid),
    ]);

  it("Analyst: a 401 on second candles downgrades to minute candles without retrying seconds", async () => {
    const second = (currency: "usd" | "token", token: Mint): LegKey => ({
      pool: SOL_USDC,
      timeframe: "second",
      currency,
      token,
    });
    const denied = { status: 401, json: { status: { error_code: 401 } } };
    const { h, price } = custom("analyst", [
      { leg: second("token", SOL), answer: denied },
      { leg: second("usd", SOL), answer: denied },
      { leg: second("usd", USDC), answer: denied },
      {
        leg: { ...usdLeg(SOL_USDC, SOL), currency: "token" },
        answer: { json: minuteCandles(SOL, USDC, 150) },
      },
      { leg: usdLeg(SOL_USDC, USDC), answer: { json: minuteCandles(USDC, SOL, 1) } },
    ]);
    const got = await price(fill(SOL, USDC, [SOL_USDC]));
    expect(got.reference?.evidence).toMatchObject({ method: "pair_1m", timeframe: "minute" });
    expect(h.calls.filter((c) => c.key.includes("/ohlcv/second"))).toHaveLength(1);
  });

  it("refuses a pair series that names a different quote and falls back to usd_*", async () => {
    const { price } = custom("demo", [
      {
        leg: { ...usdLeg(SOL_USDC, SOL), currency: "token" },
        answer: { json: minuteCandles(SOL, JUP, 150) },
      },
      { leg: usdLeg(SOL_USDC, SOL), answer: { json: minuteCandles(SOL, USDC, 150) } },
      { leg: usdLeg(SOL_USDC, USDC), answer: { json: minuteCandles(USDC, SOL, 1) } },
    ]);
    const got = await price(fill(SOL, USDC, [SOL_USDC]));
    expect(got.reference?.evidence.method).toBe("usd_1m");
    expect(got.reference?.price.value.quote).toBe(USDC);
  });
});

describe("pools failures", () => {
  it("a failed pools call with no other candidate is bad_response, not no_pool", async () => {
    const { price } = custom("demo", [], { [JUP]: { status: 503 } });
    expect(await price(fill(JUP, SOL))).toEqual({
      reference: null,
      unpricedReason: "bad_response",
      retryAt: null,
    });
  });

  it("an unknown mint (404) is still no_pool", async () => {
    const { price } = custom("demo", [], { [JUP]: { status: 404, json: { errors: [] } } });
    expect((await price(fill(JUP, SOL))).unpricedReason).toBe("no_pool");
  });
});
