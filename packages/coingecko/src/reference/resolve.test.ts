import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice, PriceFillInput } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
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
  attributes: { address, reserve_in_usd: "1000" },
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
