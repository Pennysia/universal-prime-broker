/**
 * Decision 0006, guard 1: a pool is a reference only with a known reserve of at least
 * MIN_REFERENCE_RESERVE_USD. Constructed pools and candles (never captured, decision 0004).
 */
import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { MIN_REFERENCE_RESERVE_USD } from "@upb/core/report-math";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice, PoolInfo } from "../types";
import { deepEnough, deepOnly } from "./candidates";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { resolveReference } from "./resolve";

const SOL = mint("So11111111111111111111111111111111111111112");
const TOKEN = mint(base58Encode(new Uint8Array(32).fill(41)));
const THIN = base58Encode(new Uint8Array(32).fill(42));
const DEEP = base58Encode(new Uint8Array(32).fill(43));
const UNKNOWN = base58Encode(new Uint8Array(32).fill(44));
const SHALLOW = base58Encode(new Uint8Array(32).fill(45));
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;

const info = (reserveUsd: string | null): PoolInfo => ({
  address: DEEP,
  dex: "dex",
  base: TOKEN,
  quote: SOL,
  reserveUsd,
});

describe("deepEnough", () => {
  it("needs a known reserve of at least $10,000", () => {
    expect(MIN_REFERENCE_RESERVE_USD).toBe(10_000n * 10n ** 18n);
    expect(deepEnough(info("10000"))).toBe(true);
    expect(deepEnough(info("1000000.5"))).toBe(true);
    expect(deepEnough(info("9999.999999999999999999"))).toBe(false);
    expect(deepEnough(info("81.23"))).toBe(false);
    expect(deepEnough(info("0"))).toBe(false);
    expect(deepEnough(info(null))).toBe(false);
    // A pinned pool that is not in the listing has no reserve: refused like any other.
    expect(deepEnough(null)).toBe(false);
  });

  it("keeps the order of the candidates it keeps and says when it refused one", () => {
    const deep = { address: DEEP, origin: "top" as const, pool: info("50000") };
    const thin = { address: THIN, origin: "in_tx" as const, pool: info("81") };
    const pinned = { address: UNKNOWN, origin: "pinned" as const, pool: null };
    expect(deepOnly([thin, pinned, deep])).toEqual({ kept: [deep], refused: true });
    expect(deepOnly([deep])).toEqual({ kept: [deep], refused: false });
    expect(deepOnly([])).toEqual({ kept: [], refused: false });
  });
});

const entry = (address: string, reserve: string | null, base: Mint = TOKEN, quote: Mint = SOL) => ({
  attributes: { address, reserve_in_usd: reserve },
  relationships: {
    base_token: { data: { id: `solana_${base}` } },
    quote_token: { data: { id: `solana_${quote}` } },
    dex: { data: { id: "pumpswap" } },
  },
});

const candles = (token: Mint, other: Mint, mid: number) => ({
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

function setup(tokenPools: unknown[], solPools: unknown[] = []) {
  const h = harness("demo", {
    [routeOf("demo", poolsRequest(TOKEN))]: { json: { data: tokenPools } },
    [routeOf("demo", poolsRequest(SOL))]: { json: { data: solPools } },
    // Every pool has candles: only the reserve decides which one is used.
    [ohlcv(THIN, "token", TOKEN)]: { json: candles(TOKEN, SOL, 0.00000001) },
    [ohlcv(THIN, "usd", SOL)]: { json: candles(SOL, TOKEN, 58.81) },
    [ohlcv(UNKNOWN, "token", TOKEN)]: { json: candles(TOKEN, SOL, 0.00000002) },
    [ohlcv(UNKNOWN, "usd", SOL)]: { json: candles(SOL, TOKEN, 58.81) },
    [ohlcv(DEEP, "token", TOKEN)]: { json: candles(TOKEN, SOL, 0.00000003) },
    [ohlcv(DEEP, "usd", SOL)]: { json: candles(SOL, TOKEN, 58.81) },
  });
  h.clock.set(NOW);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  const fill: FillToPrice = {
    signature: "sig-thin",
    wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    blockTime: FILL_AT,
    sell: { mint: TOKEN, raw: raw(3_119_130_880_000n), decimals: 6 },
    buy: { mint: SOL, raw: raw(37_438_000n), decimals: 9 },
    // The swap went through the thin pool.
    accountKeys: [THIN],
  };
  const price = (pinned: string | null = null) =>
    resolveReference(
      {
        fill,
        ownSwaps: [],
        pinnedPools: new Map(pinned === null ? [] : [[TOKEN, pinned]]),
      },
      deps,
    );
  return { h, price };
}

describe("reference selection with the reserve guard", () => {
  it("refuses the $81 pool the swap touched and uses the next deep pool", async () => {
    const { h, price } = setup([entry(THIN, "81.23"), entry(DEEP, "25000")]);
    const got = await price();
    expect(got.unpricedReason).toBeNull();
    expect(got.reference?.evidence.pools).toEqual([DEEP]);
    // The thin pool's candles are never fetched.
    expect(h.calls.some((c) => c.key.includes(THIN))).toBe(false);
  });

  it("reaches a deep pool ranked below three thin ones", async () => {
    const { h, price } = setup([
      entry(THIN, "3000"),
      entry(UNKNOWN, "6000"),
      entry(SHALLOW, "9000"),
      entry(DEEP, "40000"),
    ]);
    const got = await price();
    expect(got.unpricedReason).toBeNull();
    expect(got.reference?.evidence.pools).toEqual([DEEP]);
    for (const thin of [THIN, UNKNOWN, SHALLOW]) {
      expect(h.calls.some((c) => c.key.includes(thin))).toBe(false);
    }
  });

  it("refuses a pool with an unknown reserve", async () => {
    const { price } = setup([entry(UNKNOWN, null), entry(DEEP, "10000")]);
    expect((await price()).reference?.evidence.pools).toEqual([DEEP]);
  });

  it("is thin_pool, not no_pool, when pools exist but none is deep enough", async () => {
    const { h, price } = setup([entry(THIN, "81.23"), entry(UNKNOWN, null)]);
    const got = await price();
    expect(got).toEqual({ reference: null, unpricedReason: "thin_pool", retryAt: null });
    expect(h.calls.some((c) => c.key.includes("/ohlcv/"))).toBe(false);
  });

  it("exempts no pinned pool: an unlisted pin is refused, a listed deep pin is used", async () => {
    const unlisted = setup([entry(THIN, "81.23")]);
    expect((await unlisted.price(UNKNOWN)).unpricedReason).toBe("thin_pool");
    const listed = setup([entry(THIN, "81.23"), entry(UNKNOWN, "9999"), entry(DEEP, "20000")]);
    expect((await listed.price(UNKNOWN)).reference?.evidence.pools).toEqual([DEEP]);
    expect((await listed.price(DEEP)).reference?.evidence.pools).toEqual([DEEP]);
  });

  it("an empty pool list is still no_pool", async () => {
    const { price } = setup([]);
    expect((await price()).unpricedReason).toBe("no_pool");
  });

  it("is no_pool when the sold token has none, even if the bought token's pool is thin", async () => {
    const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const { price } = setup([], [entry(THIN, "500", SOL, USDC)]);
    expect((await price()).unpricedReason).toBe("no_pool");
  });
});
