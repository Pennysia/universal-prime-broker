import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice, PriceFillInput } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { priceFill, repriceFromEvidence } from "./price-fill";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL_A = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const POOL_B = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;

const entry = (address: string, reserve = "1000000") => ({
  attributes: { address, reserve_in_usd: reserve },
  relationships: {
    base_token: { data: { id: `solana_${SOL}` } },
    quote_token: { data: { id: `solana_${USDC}` } },
    dex: { data: { id: "dex" } },
  },
});
const body = (token: Mint, other: Mint, mid: number) => ({
  data: {
    attributes: {
      ohlcv_list: [
        [(NOON - MIN) / 1000, mid, mid * 1.002, mid * 0.999, mid * 1.001, 1],
        [(NOON - 2 * MIN) / 1000, mid, mid * 1.001, mid * 0.998, mid, 1],
      ],
    },
  },
  meta: { base: { address: token }, quote: { address: other } },
});
const ohlcv = (pool: string, currency: "usd" | "token", token: Mint) =>
  routeOf(
    "demo",
    ohlcvRequest(fillQuery({ pool, timeframe: "minute", currency, token }, FILL_AT, NOW)),
  );

const fill: FillToPrice = {
  signature: "sig",
  wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
  blockTime: FILL_AT,
  sell: { mint: SOL, raw: raw(1_000_000_000n), decimals: 9 },
  buy: { mint: USDC, raw: raw(150_000_000n), decimals: 6 },
  accountKeys: [POOL_B],
};
const input: PriceFillInput = { fill, ownSwaps: [], pinnedPools: new Map() };

function setup(poolBDown = false, poolBReserve = "1000000") {
  const pools = { json: { data: [entry(POOL_A), entry(POOL_B, poolBReserve)] } };
  const h = harness("demo", {
    [routeOf("demo", poolsRequest(SOL))]: pools,
    [routeOf("demo", poolsRequest(USDC))]: pools,
    [ohlcv(POOL_A, "token", SOL)]: { json: body(SOL, USDC, 150) },
    [ohlcv(POOL_A, "usd", USDC)]: { json: body(USDC, SOL, 1) },
    [ohlcv(POOL_B, "token", SOL)]: poolBDown ? { status: 503 } : { json: body(SOL, USDC, 151) },
    [ohlcv(POOL_B, "usd", USDC)]: { json: body(USDC, SOL, 1) },
  });
  h.clock.set(NOON + 60 * MIN);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  return { h, deps };
}

describe("priceFill", () => {
  it("prices from the pool the swap touched, with buyUsd for valuation", async () => {
    const { deps } = setup();
    const got = await priceFill(input, deps);
    expect(got.reference?.evidence.pools).toEqual([POOL_B]);
    expect(got.reference?.buyUsd?.value).toMatchObject({ base: USDC, quote: "usd" });
  });

  it("same evidence → same result", async () => {
    const { deps } = setup();
    const first = await priceFill(input, deps);
    const evidence = first.reference?.evidence;
    expect(evidence).toBeDefined();
    if (evidence === undefined) return;
    expect(await repriceFromEvidence(input, evidence, deps)).toEqual(first);
    const other = setup();
    expect(await repriceFromEvidence(input, evidence, other.deps)).toEqual(first);
  });

  it("does not reproduce a derived dollar value: null, never another pool's", async () => {
    // No USDC USD candle in the pair pool, so USDC's value is derived from SOL's in POOL_A.
    const pools = { json: { data: [entry(POOL_A), entry(POOL_B)] } };
    const make = () => {
      const h = harness("demo", {
        [routeOf("demo", poolsRequest(SOL))]: pools,
        [routeOf("demo", poolsRequest(USDC))]: pools,
        [ohlcv(POOL_B, "token", SOL)]: { json: body(SOL, USDC, 150) },
        [ohlcv(POOL_A, "usd", SOL)]: { json: body(SOL, USDC, 150) },
      });
      h.clock.set(NOW);
      const deps = {
        profile: h.profile,
        clock: h.clock,
        pools: createPoolsLoader(h.call, h.clock),
        candles: createCandleLoader(h.call, h.clock),
      };
      return { h, deps };
    };
    const first = await priceFill(input, make().deps);
    const reference = first.reference ?? never();
    expect(reference.buyUsd?.source.endpoint).toBe(
      "GT pool OHLCV minute, derived from the sold token",
    );
    const again = make();
    const re = await repriceFromEvidence(input, reference.evidence, again.deps);
    expect(re).toEqual({ ...first, reference: { ...reference, buyUsd: null } });
    expect(again.h.calls.some((c) => c.key.includes(POOL_A) && c.key.includes("/ohlcv/"))).toBe(
      false,
    );
  });

  it("budget → unpriced budget, never a different pool", async () => {
    const { deps } = setup();
    const first = await priceFill(input, deps);
    const evidence = first.reference?.evidence ?? never();
    const fresh = setup();
    fresh.h.budget.record("https://api.coingecko.com", {
      kind: "rate_limited",
      retryAfterMs: 9_000,
    });
    const got = await repriceFromEvidence(input, evidence, fresh.deps);
    expect(got).toEqual({
      reference: null,
      unpricedReason: "budget",
      retryAt: fresh.h.clock.now() + 9_000,
    });
    expect(fresh.h.calls).toHaveLength(0);
  });

  it("a failing pool moves on in priceFill, but repricing its evidence does not", async () => {
    const { deps } = setup(true);
    const got = await priceFill(input, deps);
    expect(got.reference?.evidence.pools).toEqual([POOL_A]);
    const evidence = { ...(got.reference?.evidence ?? never()), pools: [POOL_B] };
    const re = await repriceFromEvidence(input, evidence, setup(true).deps);
    expect(re).toEqual({ reference: null, unpricedReason: "bad_response", retryAt: null });
  });

  it("refuses stored evidence whose pool is no longer deep enough (decision 0006)", async () => {
    const { deps } = setup();
    const evidence = (await priceFill(input, deps)).reference?.evidence ?? never();
    expect(evidence.pools).toEqual([POOL_B]);
    const drained = setup(false, "9999");
    const re = await repriceFromEvidence(input, evidence, drained.deps);
    expect(re).toEqual({ reference: null, unpricedReason: "thin_pool", retryAt: null });
    expect(drained.h.calls.some((c) => c.key.includes("/ohlcv/"))).toBe(false);
    const unlisted = { ...evidence, pools: ["11111111111111111111111111111111"] };
    expect(await repriceFromEvidence(input, unlisted, setup().deps)).toMatchObject({
      unpricedReason: "thin_pool",
    });
  });

  it("refuses evidence that does not describe the fill, and zero amounts", async () => {
    const { deps } = setup();
    const first = await priceFill(input, deps);
    const evidence = first.reference?.evidence ?? never();
    expect(
      await repriceFromEvidence(input, { ...evidence, tokenParam: [USDC] }, deps),
    ).toMatchObject({
      unpricedReason: "bad_response",
    });
    const zero = { ...input, fill: { ...fill, buy: { ...fill.buy, raw: raw(0n) } } };
    expect(await priceFill(zero, deps)).toMatchObject({ unpricedReason: "amount_unsafe" });
  });
});

function never(): never {
  throw new Error("expected a value");
}
