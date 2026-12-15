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

/** Attempts Analyst+ token-wide multi-pool OHLCV via CoinGecko client; fails closed cleanly. */
export async function tryLoadTokenWideOhlcv(
  loader: TokenOhlcvLoader | undefined,
  mint: Mint,
  range: ChartRange,
): Promise<TokenWideOhlcvOutcome> {
  if (loader === undefined) return { ok: false, reason: "unavailable" };
  const spec = CHART_SPECS[range];
  const res = await loader(mint, spec.timeframe, spec.aggregate, "interactive").catch(() => ({
    ok: false as const,
    reason: "unreachable" as const,
    retryAt: null,
  }));
  if (!res.ok) return { ok: false, reason: res.reason };
  const candles = fromTokenOhlcvCandles(res.value.candles);
  if (candles.length === 0) return { ok: false, reason: "empty_candles" };
  return { ok: true, candles };
}
