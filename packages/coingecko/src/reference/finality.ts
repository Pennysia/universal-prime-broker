/**
 * Candle finality (design 4.3-4.4, C2). A candle is final once INDEX_LAG_MS has passed since
 * it ended: before that GeckoTerminal may still add trades to it. A response whose every
 * candle is final (the range ends with the candle containing before_timestamp) is cached for
 * up to a day. A response that may still hold a filling candle is cached for RECENT_TTL_MS
 * only, so a fill's retry after a budget wait reuses it instead of fetching it again (on the
 * keyless plan a fill needs more calls than one minute's budget, and without this it never
 * finished). That is safe: selection judges each candle against the series' own fetchedAt, so
 * a candle that was still filling when we fetched it can only make the answer `pending`.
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

/** How long a series that may hold a filling candle is reused. */
export const RECENT_TTL_MS = 120_000;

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

/** Cached in memory (final ranges ≤ 24 h, recent ranges RECENT_TTL_MS), single-flight. */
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
      if (result.ok && !storeIfFinal(cache, result.value)) {
        cache.set(key, result.value, RECENT_TTL_MS);
      }
      return result;
    });
  };
}
