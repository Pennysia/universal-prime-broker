import { mint, priceE18, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it, vi } from "vitest";
import { CG_MAX_TTL_MS, createTtlCache } from "../cache";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { harness, routeOf } from "../harness.test";
import type { Candle, CandleQuery, CandleSeries } from "../types";
import {
  candleEnd,
  createCandleLoader,
  finalCandles,
  isFinal,
  RECENT_TTL_MS,
  rangeFinal,
  storeIfFinal,
} from "./finality";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOON = 1_796_904_000_000;
const p = priceE18(150n * 10n ** 18n);
const candle = (start: number): Candle => ({
  start: unixMs(start),
  open: p,
  high: p,
  low: p,
  close: p,
});
const query = (beforeMs: number): CandleQuery => ({
  pool: POOL,
  timeframe: "minute",
  currency: "usd",
  token: SOL,
  beforeMs: unixMs(beforeMs),
  limit: 3,
});
const series = (beforeMs: number, fetchedAt: number): CandleSeries => ({
  query: query(beforeMs),
  base: SOL,
  quote: "usd",
  candles: [candle(beforeMs - 120_000), candle(beforeMs - 60_000), candle(beforeMs)],
  fetchedAt: unixMs(fetchedAt),
});

describe("isFinal", () => {
  it("is final exactly INDEX_LAG_MS after the candle ended", () => {
    const c = candle(NOON);
    expect(candleEnd(c, "minute")).toBe(NOON + 60_000);
    expect(isFinal(c, "minute", NOON + 60_000 + INDEX_LAG_MS - 1)).toBe(false);
    expect(isFinal(c, "minute", NOON + 60_000 + INDEX_LAG_MS)).toBe(true);
    expect(isFinal(c, "second", NOON + 1_000 + INDEX_LAG_MS)).toBe(true);
  });

  it("keeps only the candles final at fetch time", () => {
    const s = series(NOON, NOON + 60_000 + INDEX_LAG_MS - 1);
    expect(finalCandles(s).map((c) => c.start)).toEqual([NOON - 120_000, NOON - 60_000]);
  });

  it("judges a range by the candle containing before_timestamp", () => {
    expect(rangeFinal(query(NOON + 30_000), NOON + 60_000 + INDEX_LAG_MS - 1)).toBe(false);
    expect(rangeFinal(query(NOON + 30_000), NOON + 60_000 + INDEX_LAG_MS)).toBe(true);
  });
});

describe("caching", () => {
  it("never stores a series that holds or may hold a non-final candle", () => {
    const cache = { set: vi.fn() };
    expect(storeIfFinal(cache, series(NOON, NOON + 60_000 + INDEX_LAG_MS - 1))).toBe(false);
    expect(cache.set).not.toHaveBeenCalled();
    expect(storeIfFinal(cache, series(NOON, NOON + 60_000 + INDEX_LAG_MS))).toBe(true);
    expect(cache.set).toHaveBeenCalledTimes(1);
  });

  it("the loader reuses a recent range briefly and serves a final one from memory", async () => {
    const body = {
      data: { attributes: { ohlcv_list: [[NOON / 1000, 150, 150, 150, 150, 1]] } },
      meta: { base: { address: SOL }, quote: { address: USDC } },
    };
    const recent = query(NOON);
    const old = query(NOON - 10 * 60_000);
    const h = harness("demo", {
      [routeOf("demo", ohlcvRequest(recent))]: { json: body },
      [routeOf("demo", ohlcvRequest(old))]: {
        json: {
          ...body,
          data: { attributes: { ohlcv_list: [[(NOON - 600_000) / 1000, 1, 1, 1, 1, 1]] } },
        },
      },
    });
    h.clock.set(NOON + 60_000);
    const cache = createTtlCache<CandleSeries>(h.clock);
    const set = vi.spyOn(cache, "set");
    const load = createCandleLoader(h.call, h.clock, cache);
    await load(recent, "report");
    await load(recent, "report");
    expect(h.calls).toHaveLength(1);
    expect(set).toHaveBeenLastCalledWith(expect.any(String), expect.anything(), RECENT_TTL_MS);
    h.clock.set(NOON + 60_000 + RECENT_TTL_MS + 1);
    await load(recent, "report");
    expect(h.calls).toHaveLength(2);
    await load(old, "report");
    await load(old, "report");
    expect(h.calls).toHaveLength(3);
    expect(set).toHaveBeenLastCalledWith(expect.any(String), expect.anything(), CG_MAX_TTL_MS);
  });
});
