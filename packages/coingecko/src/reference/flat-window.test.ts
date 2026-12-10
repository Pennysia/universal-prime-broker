/**
 * Decision 0006, rule 5, end to end: a stable pair's flat candles in a pool that passed the
 * reserve guard get the floor band and a priced row; too few candles stay thin_pool; a window
 * with distinct prices keeps its measured band.
 */
import { buildFillRow, type ParsedSwap } from "@upb/core/fill-row";
import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { BAND_FLOOR_CENTI_BPS } from "@upb/core/report-math";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { resolveReference } from "./resolve";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const WALLET = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;

type Row = [number, number, number, number, number, number];

/** `n` closed minute candles before the fill at `price` (flat), newest first as GT sends them. */
const flatRows = (n: number, price: number): Row[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (NOON - (i + 1) * MIN) / 1000;
    return [t, price, price, price, price, 1] as Row;
  });

const ohlcv = (rows: Row[], token: Mint, other: Mint) => ({
  data: { attributes: { ohlcv_list: rows } },
  meta: { base: { address: token }, quote: { address: other } },
});

function setup(pairRows: Row[], reserve = "50000") {
  const entry = {
    attributes: { address: POOL, reserve_in_usd: reserve },
    relationships: {
      base_token: { data: { id: `solana_${USDC}` } },
      quote_token: { data: { id: `solana_${USDT}` } },
      dex: { data: { id: "dex" } },
    },
  };
  const candles = (currency: "usd" | "token", token: Mint) =>
    routeOf(
      "demo",
      ohlcvRequest(fillQuery({ pool: POOL, timeframe: "minute", currency, token }, FILL_AT, NOW)),
    );
  const h = harness("demo", {
    [routeOf("demo", poolsRequest(USDC))]: { json: { data: [entry] } },
    [routeOf("demo", poolsRequest(USDT))]: { json: { data: [entry] } },
    [candles("token", USDC)]: { json: ohlcv(pairRows, USDC, USDT) },
    [candles("usd", USDT)]: { json: ohlcv(flatRows(9, 1), USDT, USDC) },
  });
  h.clock.set(NOW);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  // The pair method only: a usd_* fallback is not what these cases are about.
  const profile = { ...h.profile, reportMethods: ["pair_1m" as const] };
  return resolveReference({ fill, ownSwaps: [], pinnedPools: new Map() }, { ...deps, profile });
}

/** 1,000 USDC sold for 999.9 USDT: 1 bp under a 1.0000 reference. */
const fill: FillToPrice = {
  signature: "sig-flat",
  wallet: WALLET,
  blockTime: FILL_AT,
  sell: { mint: USDC, raw: raw(1_000_000_000n), decimals: 6 },
  buy: { mint: USDT, raw: raw(999_900_000n), decimals: 6 },
  accountKeys: [POOL],
};

const swap: ParsedSwap = {
  signature: fill.signature,
  slot: 300_000_000n,
  blockTime: FILL_AT,
  wallet: WALLET,
  sell: { ...fill.sell, program: "spl-token", symbol: "USDC" },
  buy: { ...fill.buy, program: "spl-token", symbol: "USDT" },
  venue: { programs: [], label: "Jupiter" },
  fees: [],
  anomalous: false,
};

describe("a deep pool's flat window (decision 0006, rule 5)", () => {
  it("flat candles in a $50,000 pool get the floor band and a priced row", async () => {
    const got = await setup(flatRows(9, 1));
    expect(got.unpricedReason).toBeNull();
    expect(got.reference?.bandCentiBps).toBe(BAND_FLOOR_CENTI_BPS.candles);
    expect(got.reference?.evidence).toMatchObject({ method: "pair_1m", distinctPrices: 1 });
    const row = buildFillRow(swap, got, null);
    expect(row.unpricedReason).toBeNull();
    expect(row.cost.vsMarketCentiBps).toBe(100n);
    expect(row.cost.class).toBe("noise");
  });

  it("a flat window with too few candles stays thin_pool", async () => {
    const got = await setup(flatRows(2, 1));
    expect(got.reference?.bandCentiBps).toBeNull();
    expect(buildFillRow(swap, got, null).unpricedReason).toBe("thin_pool");
  });

  it("a pool under the reserve minimum is still refused", async () => {
    const got = await setup(flatRows(9, 1), "9999");
    expect(got).toMatchObject({ reference: null, unpricedReason: "thin_pool" });
  });

  it("a window with distinct prices keeps its measured band", async () => {
    const rows: Row[] = [
      [(NOON - MIN) / 1000, 1, 1.004, 0.998, 1, 1],
      [(NOON - 2 * MIN) / 1000, 1, 1.001, 0.999, 1, 1],
    ];
    const got = await setup(rows);
    // (1.004 − 0.998) / 1 / 2 = 0.3% = 3,000 centi-bps.
    expect(got.reference?.bandCentiBps).toBe(3_000n);
    expect(buildFillRow(swap, got, null).unpricedReason).toBeNull();
  });
});
