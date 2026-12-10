/**
 * Replay of the stable-pair row from the keyless live run of 2026-12-11: wallet F1ZRd2Urz…
 * swapped USDC → FCNY (a CNY stablecoin) through Jupiter and Titan; vsMarket was −0.001% to
 * −0.041%, yet every row was thin_pool because the candles were flat. Built by hand from those
 * numbers: the FCNY mint and the pool are fixture addresses, the rate (7.1 FCNY per USDC) and
 * the reserve are round figures. Under decision 0006, rule 5 the row is priced against the
 * floor band and classed by the usual rules.
 */
import { buildFillRow, type ParsedSwap } from "@upb/core/fill-row";
import { type Mint, mint, priceE18, raw, unixMs, wallet } from "@upb/core/model/amount";
import { BAND_FLOOR_CENTI_BPS, bandFromWindow } from "@upb/core/report-math";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { resolveReference } from "./resolve";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** Fixture addresses (base58 of 32 ASCII bytes), not the live ones. */
const FCNY = mint("5jH4kVYuSeXF3GcmEb1wRVugrrqRJ4tiUjePY9JFRBJY");
const POOL = "6k5J9vnLhMTBGHeD5vDdEQwzADJv86PJgARXRssGmnYx";
const WALLET = wallet("F1ZRd2UrzzNLuQYpCQFHg2aPFQUqJ9yXQznnHafEey7g");
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;
/** FCNY per USDC, and USD per FCNY, flat over the whole window. */
const RATE = 7.1;
const FCNY_USD = 0.1408;

type Row = [number, number, number, number, number, number];

/** Nine flat closed minute candles before the fill, newest first as GeckoTerminal sends them. */
const flat = (price: number): Row[] =>
  Array.from({ length: 9 }, (_, i) => {
    const t = (NOON - (i + 1) * MIN) / 1000;
    return [t, price, price, price, price, 1] as Row;
  });

const ohlcv = (rows: Row[], token: Mint, other: Mint) => ({
  data: { attributes: { ohlcv_list: rows } },
  meta: { base: { address: token }, quote: { address: other } },
});

function price(f: FillToPrice) {
  const entry = {
    attributes: { address: POOL, reserve_in_usd: "1200000" },
    relationships: {
      base_token: { data: { id: `solana_${USDC}` } },
      quote_token: { data: { id: `solana_${FCNY}` } },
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
    [routeOf("demo", poolsRequest(FCNY))]: { json: { data: [entry] } },
    [candles("token", USDC)]: { json: ohlcv(flat(RATE), USDC, FCNY) },
    [candles("usd", FCNY)]: { json: ohlcv(flat(FCNY_USD), FCNY, USDC) },
  });
  h.clock.set(NOW);
  return resolveReference(
    { fill: f, ownSwaps: [], pinnedPools: new Map() },
    {
      profile: h.profile,
      clock: h.clock,
      pools: createPoolsLoader(h.call, h.clock),
      candles: createCandleLoader(h.call, h.clock),
    },
  );
}

/** 1,000 USDC sold; `landed` FCNY (6 decimals) delivered. Market: 7,100 FCNY. */
function swapOf(landed: bigint): { fill: FillToPrice; swap: ParsedSwap } {
  const fill: FillToPrice = {
    signature: `sig-fcny-${landed}`,
    wallet: WALLET,
    blockTime: FILL_AT,
    sell: { mint: USDC, raw: raw(1_000_000_000n), decimals: 6 },
    buy: { mint: FCNY, raw: raw(landed), decimals: 6 },
    accountKeys: [POOL],
  };
  const swap: ParsedSwap = {
    signature: fill.signature,
    slot: 300_000_000n,
    blockTime: FILL_AT,
    wallet: WALLET,
    sell: { ...fill.sell, program: "spl-token", symbol: "USDC" },
    buy: { ...fill.buy, program: "spl-token", symbol: "FCNY" },
    venue: { programs: [], label: "Titan" },
    fees: [],
    anomalous: false,
  };
  return { fill, swap };
}

describe("replay: the stable-pair row (USDC → FCNY, vsMarket −0.013%)", () => {
  it("the flat window alone would be thin: the rule is what prices it", () => {
    const close = priceE18(71n * 10n ** 17n);
    const points = Array.from({ length: 9 }, () => ({ high: close, low: close }));
    expect(bandFromWindow(points, close, "pair_1m").bandCentiBps).toBeNull();
    expect(bandFromWindow(points, close, "pair_1m", { deepPool: true }).bandCentiBps).toBe(
      BAND_FLOOR_CENTI_BPS.candles,
    );
  });

  it("is priced with the floor band and reads as noise", async () => {
    // 7,100 × 1.00013 = 7,100.923 FCNY landed: 0.013% above the market.
    const { fill, swap } = swapOf(7_100_923_000n);
    const priced = await price(fill);
    expect(priced.unpricedReason).toBeNull();
    const ref = priced.reference;
    expect(ref?.evidence).toMatchObject({
      method: "pair_1m",
      pools: [POOL],
      tokenParam: [USDC],
      distinctPrices: 1,
    });
    expect(ref?.bandCentiBps).toBe(BAND_FLOOR_CENTI_BPS.candles);
    const row = buildFillRow(swap, priced, null);
    expect(row.unpricedReason).toBeNull();
    expect(row.cost.marketOut).toBe(7_100_000_000n);
    expect(row.cost.vsMarketCentiBps).toBe(-130n);
    expect(row.cost.lowerBoundCentiBps).toBe(-1_130n);
    expect(row.cost.class).toBe("noise");
    // 0.923 FCNY better than the market: a negative cost at $0.1408 per FCNY.
    expect(row.cost.costUsd).toBeLessThan(0n);
  });

  it("the run's range, −0.001% to −0.041%, is noise; past the band it would be a class", async () => {
    const cases: [bigint, string][] = [
      [7_100_071_000n, "noise"], // −0.001%
      [7_102_911_000n, "noise"], // −0.041%
      [7_108_520_000n, "improvement"], // −0.12%, past the 10 bps floor
      [7_092_190_000n, "cost"], // +0.11%
    ];
    for (const [landed, expected] of cases) {
      const { fill, swap } = swapOf(landed);
      const row = buildFillRow(swap, await price(fill), null);
      expect(row.unpricedReason).toBeNull();
      expect(row.cost.class).toBe(expected);
    }
  });
});
