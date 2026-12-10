/**
 * Candle finality (design 4.3-4.4, C2). A candle is final once INDEX_LAG_MS has passed since
 * it ended: before that GeckoTerminal may still add trades to it. Non-final candles are never
 * cached. A response is cached only when every candle its range can hold is final (the range
 * ends with the candle containing before_timestamp), so a cache hit can never hide a candle
 * that was still filling when we fetched it.
 */
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { Clock } from "@upb/core/model/runtime";
import { CG_MAX_TTL_MS, createTtlCache, singleFlight, type TtlCache } from "../cache";
import type { CgCall } from "../call";
import { fetchCandles, INTERVAL_MS } from "../endpoints/ohlcv";
import type { Candle, CandleQuery, CandleSeries, CgPriority, CgResult, Timeframe } from "../types";

export function candleEnd(candle: Candle, timeframe: Timeframe): number {
  return candle.start + INTERVAL_MS[timeframe];
}

export function isFinal(candle: Candle, timeframe: Timeframe, fetchedAt: number): boolean {
  return fetchedAt - candleEnd(candle, timeframe) >= INDEX_LAG_MS;
}

/** The candles of a series that were final when it was fetched. */
export function finalCandles(series: CandleSeries): Candle[] {
  const tf = series.query.timeframe;
  return series.candles.filter((c) => isFinal(c, tf, series.fetchedAt));
}

/** True when the newest candle the query can return was final at `fetchedAt`. */
export function rangeFinal(query: CandleQuery, fetchedAt: number): boolean {
  const interval = INTERVAL_MS[query.timeframe];
  const lastStart = Math.floor(query.beforeMs / interval) * interval;
  return fetchedAt - (lastStart + interval) >= INDEX_LAG_MS;
}

export function candleKey(query: CandleQuery): string {
  return [
    query.pool,
    query.timeframe,
    query.currency,
    query.token,
    Math.floor(query.beforeMs / 1000),
    query.limit,
  ].join("|");
}

/** Stores the series only when its whole range is final; returns whether it stored. */
export function storeIfFinal(
  cache: Pick<TtlCache<CandleSeries>, "set">,
  series: CandleSeries,
): boolean {
  if (!rangeFinal(series.query, series.fetchedAt)) return false;
  cache.set(candleKey(series.query), series, CG_MAX_TTL_MS);
  return true;
}

export type CandleLoader = (
  query: CandleQuery,
  priority: CgPriority,
) => Promise<CgResult<CandleSeries>>;

/** Cached (final ranges only, ≤ 24 h, memory), single-flight per query. */
export function createCandleLoader(
  call: CgCall,
  clock: Clock,
  cache: TtlCache<CandleSeries> = createTtlCache<CandleSeries>(clock, 5_000),
): CandleLoader {
  const flight = singleFlight<CgResult<CandleSeries>>();
  return (query, priority) => {
    const key = candleKey(query);
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const result = await fetchCandles(call, query, priority);
      if (result.ok) storeIfFinal(cache, result.value);
      return result;
    });
  };
}
