/**
 * Multi-timeframe chart loader combining CoinGecko `/coins/{id}/market_chart` (canonical global
 * prices, market cap, circulating supply, and fallback USD volume) with GeckoTerminal/Onchain
 * pool OHLCV candles. Strictly in-memory SWR <= 24 h; never synthesizes prices or volume bars.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { isAddress, type Mint, type TokenInfo } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  buildChartOverlays,
  CHART_SPECS,
  parseOhlcvCandles,
  pickBestPool,
  selectPriceSeries,
  sliceForRange,
  toPriceCandles,
} from "./chart-parse";
import {
  type ChartScope,
  isBetterPoolFallback,
  isShortAllPoolsHistory,
  parseChartScope,
  type ScopedTokenChartResponse,
  tryLoadTokenWideOhlcv,
} from "./chart-scope";
import { DEFAULT_UPSTREAM_TIMEOUT_MS, fetchJsonWithTimeout, resolveOnchainEndpoint } from "./http";
import { type CandlePoint, CHART_RANGES, type ChartMetric, type ChartRange } from "./types";

export { type ChartScope, parseChartScope, type ScopedTokenChartResponse };

const MAX_CACHE_ENTRIES = 250;
const MIN_HISTORY_BY_RANGE: Partial<Record<ChartRange, number>> = { "1Y": 180, ALL: 365 };

const unavailableChart = (
  mint: Mint,
  range: ChartRange,
  poolAddress: string | null,
  reason: string,
  requestedScope: ChartScope = "pool",
  scopeFallbackReason: string | null = null,
): ScopedTokenChartResponse => ({
  mint,
  range,
  poolAddress,
  candles: [],
  source: null,
  observedAt: null,
  reason,
  scope: "pool",
  requestedScope,
  scopeFallbackReason,
});

class ChartLoadError extends Error {
  constructor(
    readonly reason: string,
    readonly poolAddress: string | null = null,
  ) {
    super(reason);
  }
}

export interface ChartLoadOptions {
  metric?: ChartMetric;
  scope?: ChartScope;
  signal?: AbortSignal;
}

export interface ChartLoaderDeps {
  coingecko: Pick<CoinGecko, "plan" | "tokenPools"> &
    Partial<Pick<CoinGeckoExtras, "marketChart" | "solanaTokenOhlcv">>;
  coingeckoKey?: Secret | null;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  tokens?: readonly TokenInfo[];
  resolveCoingeckoId?: (mint: Mint) => Promise<string | null>;
  timeoutMs?: number;
}

export interface ChartLoader {
  load(
    mint: Mint,
    range: ChartRange,
    signalOrOptions?: AbortSignal | ChartLoadOptions,
  ): Promise<ScopedTokenChartResponse>;
}

export function createChartLoader(deps: ChartLoaderDeps): ChartLoader {
  const { coingecko, coingeckoKey, fetch, clock, timers } = deps;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const pinnedByMint = new Map<string, string>();
  const cgIdByMint = new Map<string, string>();
  for (const token of deps.tokens ?? REVIEWED_TOKENS) {
    if (token.referencePool !== null && isAddress(token.referencePool)) {
      pinnedByMint.set(token.mint, token.referencePool);
    }
    if (token.coingeckoId !== null) cgIdByMint.set(token.mint, token.coingeckoId);
  }

  const caches = new Map<ChartRange, SwrCache<ScopedTokenChartResponse>>();
  for (const range of CHART_RANGES) {
    const spec = CHART_SPECS[range];
    caches.set(
      range,
      deps.cache.create<ScopedTokenChartResponse>(`market.chart.${range}`, {
        freshMs: spec.freshMs,
        staleMs: spec.staleMs,
        maxEntries: MAX_CACHE_ENTRIES,
      }),
    );
  }

  async function resolveCgId(mint: Mint): Promise<string | null> {
    const pinned = cgIdByMint.get(mint);
    if (pinned !== undefined) return pinned;
    if (deps.resolveCoingeckoId === undefined) return null;
    try {
      return await deps.resolveCoingeckoId(mint);
    } catch {
      return null;
    }
  }

  async function fetchPoolOhlcv(mint: Mint, range: ChartRange, signal: AbortSignal) {
    let poolAddress: string | null = pinnedByMint.get(mint) ?? null;
    if (poolAddress === null) {
      const poolsRes = await coingecko.tokenPools(mint, "interactive");
      if (!poolsRes.ok) throw new ChartLoadError(poolsRes.reason);
      poolAddress = pickBestPool(poolsRes.value);
    }
    if (poolAddress === null) throw new ChartLoadError("no_pool", null);
    const spec = CHART_SPECS[range];
    const endpoint = resolveOnchainEndpoint(coingecko, coingeckoKey);
    const params = new URLSearchParams({
      aggregate: String(spec.aggregate),
      limit: String(spec.limit),
      currency: "usd",
      token: mint,
    });
    const url = `${endpoint.baseUrl}/networks/solana/pools/${poolAddress}/ohlcv/${spec.timeframe}?${params.toString()}`;
    const res = await fetchJsonWithTimeout({
      fetch,
      timers,
      url,
      headers: endpoint.headers,
      timeoutMs,
      signal,
    });
    if (!res.ok) throw new ChartLoadError(res.reason, poolAddress);
    const candles = parseOhlcvCandles(res.json, mint);
    if (candles === null) throw new ChartLoadError("bad_response", poolAddress);
    return { poolAddress, candles };
  }

  async function fetchMarketChart(mint: Mint, range: ChartRange) {
    if (coingecko.marketChart === undefined) return null;
    const cgId = await resolveCgId(mint);
    if (cgId === null) return null;
    const res = await coingecko.marketChart(
      cgId,
      CHART_SPECS[range].marketChartDays,
      "interactive",
    );
    return res.ok ? res.value : null;
  }

  return {
    async load(mint, range, signalOrOptions) {
      const swr = caches.get(range);
      if (swr === undefined) return unavailableChart(mint, range, null, "invalid_range");
      const opts =
        signalOrOptions instanceof AbortSignal
          ? { metric: "price" as const, scope: "pool" as const, signal: signalOrOptions }
          : (signalOrOptions ?? {});
      const metric: ChartMetric = opts.metric ?? "price";
      const requestedScope: ChartScope = opts.scope ?? "pool";
      const baseKey = metric === "mcap" ? `${mint}:mcap` : mint;
      const cacheKey = requestedScope === "all-pools" ? `${baseKey}:all-pools` : baseKey;

      try {
        return await swr.get(cacheKey, async (cacheSignal) => {
          const signal = opts.signal ? AbortSignal.any([opts.signal, cacheSignal]) : cacheSignal;
          const loadOhlcv = async (): Promise<{
            readonly poolAddress: string | null;
            readonly candles: CandlePoint[];
            readonly scope: ChartScope;
            readonly scopeFallbackReason: string | null;
          }> => {
            if (requestedScope === "all-pools") {
              const allRes = await tryLoadTokenWideOhlcv(coingecko.solanaTokenOhlcv, mint, range);
              if (allRes.ok) {
                if (isShortAllPoolsHistory(range, allRes.candles, clock.now())) {
                  const fallback = await fetchPoolOhlcv(mint, range, signal).catch(() => null);
                  if (
                    fallback !== null &&
                    isBetterPoolFallback(range, allRes.candles, fallback.candles)
                  ) {
                    return { ...fallback, scope: "pool", scopeFallbackReason: "partial_history" };
                  }
                }
                return {
                  poolAddress: null,
                  candles: allRes.candles,
                  scope: "all-pools",
                  scopeFallbackReason: null,
                };
              }
              const fallback = await fetchPoolOhlcv(mint, range, signal);
              return { ...fallback, scope: "pool", scopeFallbackReason: allRes.reason };
            }
            const single = await fetchPoolOhlcv(mint, range, signal);
            return { ...single, scope: "pool", scopeFallbackReason: null };
          };

          const [ohlcvOutcome, mc] = await Promise.all([
            loadOhlcv()
              .then((val) => ({ ok: true as const, val }))
              .catch((thrown: unknown) => ({
                ok: false as const,
                err:
                  thrown instanceof ChartLoadError
                    ? thrown
                    : new ChartLoadError("upstream_unavailable"),
              })),
            fetchMarketChart(mint, range),
          ]);

          const poolAddress = ohlcvOutcome.ok
            ? ohlcvOutcome.val.poolAddress
            : ohlcvOutcome.err.poolAddress;
          const rawCandles: CandlePoint[] = ohlcvOutcome.ok ? ohlcvOutcome.val.candles : [];
          const effectiveScope: ChartScope = ohlcvOutcome.ok ? ohlcvOutcome.val.scope : "pool";
          const scopeFallbackReason = ohlcvOutcome.ok
            ? ohlcvOutcome.val.scopeFallbackReason
            : requestedScope === "all-pools"
              ? ohlcvOutcome.err.reason
              : null;

          if (rawCandles.length === 0 && mc === null) {
            throw ohlcvOutcome.ok
              ? new ChartLoadError("empty_candles", poolAddress)
              : ohlcvOutcome.err;
          }

          const now = clock.now();
          const minHistory = MIN_HISTORY_BY_RANGE[range] ?? 0;
          let candles = rawCandles;
          let source: "geckoterminal" | "coingecko" = "geckoterminal";

          if (mc !== null) {
            if (rawCandles.length === 0) {
              candles = toPriceCandles(sliceForRange(mc.prices, range));
              source = "coingecko";
            } else if (minHistory > 0 && rawCandles.length < minHistory) {
              const firstT = rawCandles[0]?.t ?? Number.POSITIVE_INFINITY;
              const prefix = toPriceCandles(mc.prices.filter((p) => p.t < firstT));
              if (prefix.length > 0) candles = [...prefix, ...rawCandles];
            }
          }

          const priceSeries = selectPriceSeries(range, rawCandles, mc, now);
          const overlays = buildChartOverlays(range, rawCandles, mc, priceSeries);
          const mcapSeries = mc !== null ? sliceForRange(mc.marketCaps, range) : [];

          return {
            mint,
            range,
            poolAddress,
            candles,
            ...(priceSeries !== undefined ? { priceSeries } : {}),
            ...(metric === "mcap" ? { marketCapSeries: mcapSeries } : {}),
            overlays,
            source,
            observedAt: now,
            reason: null,
            scope: effectiveScope,
            requestedScope,
            scopeFallbackReason,
          };
        });
      } catch (thrown) {
        return thrown instanceof ChartLoadError
          ? unavailableChart(mint, range, thrown.poolAddress, thrown.reason, requestedScope)
          : unavailableChart(mint, range, null, "upstream_unavailable", requestedScope);
      }
    },
  };
}
