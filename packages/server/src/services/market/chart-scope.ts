/**
 * Token-wide (`scope=all-pools`) OHLCV helper for `chart.ts`:
 * routes through CoinGecko client/budget (`cg.solanaTokenOhlcv`) and returns typed
 * fallback reasons on Demo/Keyless (`plan_error`), unavailable loaders, or empty candles.
 */
import type { TokenOhlcvCandle, TokenOhlcvLoader } from "@upb/coingecko/endpoints/token-market";
import type { Mint } from "@upb/core/model/amount";
import { CHART_SPECS } from "./chart-parse";
import type { CandlePoint, ChartRange, TokenChartResponse } from "./types";

export type ChartScope = "pool" | "all-pools";

export interface ScopedTokenChartResponse extends TokenChartResponse {
  readonly scope?: ChartScope;
  readonly requestedScope?: ChartScope;
  readonly scopeFallbackReason?: string | null;
}

/** Parses optional `?scope=` query parameter; defaults omitted/empty to `"pool"`. */
export function parseChartScope(raw: unknown): ChartScope | null {
  if (raw === undefined || raw === "" || raw === "pool") return "pool";
  if (raw === "all-pools") return "all-pools";
  return null;
}

export function fromTokenOhlcvCandles(candles: readonly TokenOhlcvCandle[]): CandlePoint[] {
  return candles.map((c) => ({
    t: c.ts,
    o: c.open,
    h: c.high,
    l: c.low,
    c: c.close,
    v: c.volume,
  }));
}

export type TokenWideOhlcvOutcome =
  | { readonly ok: true; readonly candles: CandlePoint[] }
  | { readonly ok: false; readonly reason: string };

/** Minimum time span expected from token-wide OHLCV before checking primary-pool fallback. */
export const MIN_ALL_POOLS_SPAN_MS: Partial<Record<ChartRange, number>> = {
  "1D": 16 * 3_600_000,
  "1W": 4 * 86_400_000,
  "1M": 18 * 86_400_000,
  "1Y": 180 * 86_400_000,
  ALL: 180 * 86_400_000,
};

/** Returns the elapsed milliseconds between the oldest and newest candle, or 0 for < 2 candles. */
export function candleSpanMs(candles: readonly CandlePoint[]): number {
  const first = candles[0];
  const last = candles[candles.length - 1];
  return first !== undefined && last !== undefined ? Math.max(0, last.t - first.t) : 0;
}

const MAX_1H_ALL_POOLS_STALE_MS = 20 * 60_000;
const RANGE_WINDOW_MS: Partial<Record<ChartRange, number>> = {
  "1H": 3_600_000,
  "1D": 86_400_000,
  "1W": 7 * 86_400_000,
  "1M": 30 * 86_400_000,
};

/** Minimum in-window candle count expected from token-wide OHLCV before checking primary-pool fallback. */
const MIN_ALL_POOLS_COUNT: Partial<Record<ChartRange, number>> = {
  "1H": 30,
  "1D": 76,
  "1W": 135,
  "1M": 144,
};

/** Returns the newest candle timestamp, or 0 when empty. */
export function latestCandleTs(candles: readonly CandlePoint[]): number {
  return candles[candles.length - 1]?.t ?? 0;
}

/** Counts candles falling inside the trailing `windowMs` ending at the newest candle. */
function recentWindowCount(candles: readonly CandlePoint[], windowMs: number): number {
  const latest = latestCandleTs(candles);
  if (latest === 0) return 0;
  let n = 0;
  for (const c of candles) {
    if (c.t >= latest - windowMs) n += 1;
  }
  return n;
}

/** True when token-wide candles are too short, stale (1H), or sparse and should check primary-pool fallback. */
export function isShortAllPoolsHistory(
  range: ChartRange,
  candles: readonly CandlePoint[],
  nowMs?: number,
): boolean {
  if (range === "1H" && nowMs !== undefined) {
    const latest = latestCandleTs(candles);
    if (latest === 0 || nowMs - latest > MAX_1H_ALL_POOLS_STALE_MS) return true;
  }
  const minSpan = MIN_ALL_POOLS_SPAN_MS[range] ?? 0;
  if (minSpan > 0 && candleSpanMs(candles) < minSpan) return true;
  const minCount = MIN_ALL_POOLS_COUNT[range] ?? 0;
  const winMs = RANGE_WINDOW_MS[range];
  if (minCount > 0 && winMs !== undefined && candles.length >= 3) {
    if (recentWindowCount(candles, winMs) < minCount) return true;
  }
  return false;
}

/** True when a single-pool fallback has better coverage, density, or 1H freshness than token-wide candles. */
export function isBetterPoolFallback(
  range: ChartRange,
  allCandles: readonly CandlePoint[],
  poolCandles: readonly CandlePoint[],
): boolean {
  if (poolCandles.length === 0) return false;
  const winMs = RANGE_WINDOW_MS[range];
  if (range === "1H") {
    return (
      (winMs !== undefined &&
        recentWindowCount(poolCandles, winMs) > recentWindowCount(allCandles, winMs)) ||
      latestCandleTs(poolCandles) > latestCandleTs(allCandles) ||
      candleSpanMs(poolCandles) > candleSpanMs(allCandles)
    );
  }
  const poolSpan = candleSpanMs(poolCandles);
  const allSpan = candleSpanMs(allCandles);
  if (poolSpan > allSpan) return true;
  const minSpan = MIN_ALL_POOLS_SPAN_MS[range] ?? 0;
  if (poolSpan < minSpan) return false;
  return winMs !== undefined
    ? recentWindowCount(poolCandles, winMs) > recentWindowCount(allCandles, winMs)
    : poolCandles.length > allCandles.length;
}

/** Attempts Analyst+ token-wide multi-pool OHLCV via CoinGecko client; fails closed cleanly. */
export async function tryLoadTokenWideOhlcv(
  loader: TokenOhlcvLoader | undefined,
  mint: Mint,
  range: ChartRange,
): Promise<TokenWideOhlcvOutcome> {
  if (loader === undefined) return { ok: false, reason: "unavailable" };
  const spec = CHART_SPECS[range];
  const res = await loader(mint, spec.timeframe, spec.aggregate, "interactive", spec.limit).catch(
    () => ({
      ok: false as const,
      reason: "unreachable" as const,
      retryAt: null,
    }),
  );
  if (!res.ok) return { ok: false, reason: res.reason };
  const candles = fromTokenOhlcvCandles(res.value.candles);
  if (candles.length === 0) return { ok: false, reason: "empty_candles" };
  return { ok: true, candles };
}
