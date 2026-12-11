/**
 * Multi-timeframe OHLCV chart loader backed by GeckoTerminal/CoinGecko Onchain pool OHLCV and
 * optional CoinGecko `/coins/{id}/market_chart` (for `?metric=mcap` or long-range `1Y`/`ALL`
 * history fallback when pool OHLCV is shorter or empty). Strictly in-memory SWR <= 24 h.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { isAddress, type Mint, type TokenInfo } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  CHART_SPECS,
  parseOhlcvCandles,
  pickBestPool,
  sliceForRange,
  toPriceCandles,
} from "./chart-parse";
import { DEFAULT_UPSTREAM_TIMEOUT_MS, fetchJsonWithTimeout, resolveOnchainEndpoint } from "./http";
import {
  type CandlePoint,
  CHART_RANGES,
  type ChartMetric,
  type ChartRange,
  type TokenChartResponse,
} from "./types";

const MAX_CACHE_ENTRIES = 250;
const MIN_HISTORY_BY_RANGE: Partial<Record<ChartRange, number>> = { "1Y": 180, ALL: 365 };

const unavailableChart = (
  mint: Mint,
  range: ChartRange,
  poolAddress: string | null,
  reason: string,
): TokenChartResponse => ({
  mint,
  range,
  poolAddress,
  candles: [],
  source: null,
  observedAt: null,
  reason,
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
  signal?: AbortSignal;
}

export interface ChartLoaderDeps {
  coingecko: Pick<CoinGecko, "plan" | "tokenPools"> & Partial<Pick<CoinGeckoExtras, "marketChart">>;
  coingeckoKey?: Secret | null;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  tokens?: readonly TokenInfo[];
  timeoutMs?: number;
}

export interface ChartLoader {
  load(
    mint: Mint,
    range: ChartRange,
    signalOrOptions?: AbortSignal | ChartLoadOptions,
  ): Promise<TokenChartResponse>;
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

  const caches = new Map<ChartRange, SwrCache<TokenChartResponse>>();
  for (const range of CHART_RANGES) {
    const spec = CHART_SPECS[range];
    caches.set(
      range,
      deps.cache.create<TokenChartResponse>(`market.chart.${range}`, {
        freshMs: spec.freshMs,
        staleMs: spec.staleMs,
        maxEntries: MAX_CACHE_ENTRIES,
      }),
    );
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

  return {
    async load(mint, range, signalOrOptions) {
      const swr = caches.get(range);
      if (swr === undefined) return unavailableChart(mint, range, null, "invalid_range");
      const opts =
        signalOrOptions instanceof AbortSignal
          ? { metric: "price" as const, signal: signalOrOptions }
          : (signalOrOptions ?? {});
      const metric: ChartMetric = opts.metric ?? "price";
      const cacheKey = metric === "mcap" ? `${mint}:mcap` : mint;

      try {
        return await swr.get(cacheKey, async (cacheSignal) => {
          const signal = opts.signal ? AbortSignal.any([opts.signal, cacheSignal]) : cacheSignal;
          let poolAddress: string | null = null;
          let candles: CandlePoint[] = [];
          let ohlcvErr: ChartLoadError | null = null;
          try {
            const ohlcv = await fetchPoolOhlcv(mint, range, signal);
            poolAddress = ohlcv.poolAddress;
            candles = ohlcv.candles;
          } catch (thrown) {
            ohlcvErr =
              thrown instanceof ChartLoadError
                ? thrown
                : new ChartLoadError("upstream_unavailable");
            poolAddress = ohlcvErr.poolAddress;
          }

          const minHistory = MIN_HISTORY_BY_RANGE[range] ?? 0;
          const needMc =
            metric === "mcap" ||
            candles.length === 0 ||
            (minHistory > 0 && candles.length < minHistory);
          if (!needMc) {
            return {
              mint,
              range,
              poolAddress,
              candles,
              source: "geckoterminal",
              observedAt: clock.now(),
              reason: null,
            };
          }

          const cgId = cgIdByMint.get(mint);
          const mcRes =
            cgId !== undefined && coingecko.marketChart !== undefined
              ? await coingecko.marketChart(cgId, CHART_SPECS[range].marketChartDays, "interactive")
              : null;
          const mc = mcRes?.ok ? mcRes.value : null;

          if (mc === null) {
            if (candles.length > 0) {
              return {
                mint,
                range,
                poolAddress,
                candles,
                ...(metric === "mcap" ? { marketCapSeries: [] } : {}),
                source: "geckoterminal",
                observedAt: clock.now(),
                reason: null,
              };
            }
            throw ohlcvErr ?? new ChartLoadError("empty_candles", poolAddress);
          }

          let mergedCandles = candles;
          let source: "geckoterminal" | "coingecko" = "geckoterminal";
          if (candles.length === 0) {
            mergedCandles = toPriceCandles(sliceForRange(mc.prices, range));
            source = "coingecko";
          } else if (minHistory > 0 && candles.length < minHistory) {
            const firstT = candles[0]?.t ?? Number.POSITIVE_INFINITY;
            const prefix = toPriceCandles(mc.prices.filter((p) => p.t < firstT));
            if (prefix.length > 0) mergedCandles = [...prefix, ...candles];
          }
          return {
            mint,
            range,
            poolAddress,
            candles: mergedCandles,
            ...(metric === "mcap" ? { marketCapSeries: sliceForRange(mc.marketCaps, range) } : {}),
            source,
            observedAt: clock.now(),
            reason: null,
          };
        });
      } catch (thrown) {
        return thrown instanceof ChartLoadError
          ? unavailableChart(mint, range, thrown.poolAddress, thrown.reason)
          : unavailableChart(mint, range, null, "upstream_unavailable");
      }
    },
  };
}
