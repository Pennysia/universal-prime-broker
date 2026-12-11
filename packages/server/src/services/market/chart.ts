/**
 * Multi-timeframe OHLCV chart loader backed by GeckoTerminal pool OHLCV endpoints and
 * in-memory SWR caches (all strictly <= 24 h, zero disk persistence). Fails closed with an
 * empty candle series and reason on upstream errors; never synthesizes prices or candles.
 */
import type { CoinGecko, PoolInfo } from "@upb/coingecko/types";
import { parseDecimal } from "@upb/core/decimal";
import { isAddress, type Mint, type TokenInfo } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  asRecord,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  fetchJsonWithTimeout,
  parseNonNegNumber,
  parsePosNumber,
  resolveOnchainEndpoint,
} from "./http";
import { type CandlePoint, CHART_RANGES, type ChartRange, type TokenChartResponse } from "./types";

export interface ChartRangeSpec {
  timeframe: "minute" | "hour" | "day";
  aggregate: number;
  limit: number;
  freshMs: number;
  staleMs: number;
}

/** Per-range GeckoTerminal OHLCV geometry and SWR cache bounds (fresh + stale <= 24 h). */
export const CHART_SPECS: Readonly<Record<ChartRange, ChartRangeSpec>> = {
  "1H": { timeframe: "minute", aggregate: 1, limit: 60, freshMs: 60_000, staleMs: 5 * 60_000 },
  "1D": {
    timeframe: "minute",
    aggregate: 15,
    limit: 96,
    freshMs: 2 * 60_000,
    staleMs: 15 * 60_000,
  },
  "1W": { timeframe: "hour", aggregate: 1, limit: 168, freshMs: 5 * 60_000, staleMs: 60 * 60_000 },
  "1M": {
    timeframe: "hour",
    aggregate: 4,
    limit: 180,
    freshMs: 15 * 60_000,
    staleMs: 2 * 60 * 60_000,
  },
  "1Y": {
    timeframe: "day",
    aggregate: 1,
    limit: 365,
    freshMs: 60 * 60_000,
    staleMs: 6 * 60 * 60_000,
  },
};

const MAX_CACHE_ENTRIES = 250;

function parseCandleRow(row: unknown): CandlePoint | null {
  if (!Array.isArray(row) || row.length < 5) return null;
  const [rawT, rawO, rawH, rawL, rawC, rawV] = row as unknown[];
  if (typeof rawT !== "number" || !Number.isSafeInteger(rawT) || rawT <= 0) return null;
  const o = parsePosNumber(rawO);
  const h = parsePosNumber(rawH);
  const l = parsePosNumber(rawL);
  const c = parsePosNumber(rawC);
  if (o === null || h === null || l === null || c === null) return null;
  if (l > h || c < l || c > h) return null;
  const v = rawV === undefined || rawV === null ? null : parseNonNegNumber(rawV);
  return { t: rawT * 1000, o, h, l, c, v };
}

/**
 * Parses a GeckoTerminal OHLCV payload strictly. Refuses responses where `meta.base.address`
 * does not match the requested mint (prevents inverted prices), or any row is malformed or has
 * a duplicate timestamp. Returns oldest-first candles or null on invalid payload.
 */
export function parseOhlcvCandles(json: unknown, requestedMint: Mint): CandlePoint[] | null {
  const body = asRecord(json);
  const meta = asRecord(body?.["meta"]);
  const baseAddress = asRecord(meta?.["base"])?.["address"];
  if (typeof baseAddress !== "string" || !isAddress(baseAddress) || baseAddress !== requestedMint) {
    return null;
  }
  const attrs = asRecord(asRecord(body?.["data"])?.["attributes"]);
  const list = attrs?.["ohlcv_list"];
  if (!Array.isArray(list)) return null;

  const candles: CandlePoint[] = [];
  for (const row of list) {
    const point = parseCandleRow(row);
    if (point === null) return null;
    candles.push(point);
  }
  candles.sort((a, b) => a.t - b.t);
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i]?.t === candles[i - 1]?.t) return null;
  }
  return candles;
}

function reserveScore(pool: PoolInfo): bigint {
  if (pool.reserveUsd === null) return -1n;
  const parsed = parseDecimal(pool.reserveUsd, 18, "truncate");
  return parsed.ok ? parsed.value : -1n;
}

function pickBestPool(pools: readonly PoolInfo[]): string | null {
  let best: { address: string; reserve: bigint } | null = null;
  for (const pool of pools) {
    if (!isAddress(pool.address)) continue;
    const reserve = reserveScore(pool);
    if (best === null || reserve > best.reserve) {
      best = { address: pool.address, reserve };
    }
  }
  return best?.address ?? null;
}

function unavailableChart(
  mint: Mint,
  range: ChartRange,
  poolAddress: string | null,
  reason: string,
): TokenChartResponse {
  return {
    mint,
    range,
    poolAddress,
    candles: [],
    source: null,
    observedAt: null,
    reason,
  };
}

class ChartLoadError extends Error {
  readonly reason: string;
  readonly poolAddress: string | null;
  constructor(reason: string, poolAddress: string | null = null) {
    super(reason);
    this.reason = reason;
    this.poolAddress = poolAddress;
  }
}

export interface ChartLoaderDeps {
  coingecko: Pick<CoinGecko, "plan" | "tokenPools">;
  coingeckoKey?: Secret | null;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  tokens?: readonly TokenInfo[];
  timeoutMs?: number;
}

export interface ChartLoader {
  load(mint: Mint, range: ChartRange, signal?: AbortSignal): Promise<TokenChartResponse>;
}

export function createChartLoader(deps: ChartLoaderDeps): ChartLoader {
  const { coingecko, coingeckoKey, fetch, clock, timers } = deps;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const pinnedByMint = new Map<string, string>();
  for (const token of deps.tokens ?? REVIEWED_TOKENS) {
    if (token.referencePool !== null && isAddress(token.referencePool)) {
      pinnedByMint.set(token.mint, token.referencePool);
    }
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

  async function resolvePool(mint: Mint): Promise<string | null> {
    const pinned = pinnedByMint.get(mint);
    if (pinned !== undefined) return pinned;
    const poolsResult = await coingecko.tokenPools(mint, "interactive");
    if (!poolsResult.ok) {
      throw new ChartLoadError(poolsResult.reason);
    }
    return pickBestPool(poolsResult.value);
  }

  return {
    async load(mint, range, signal) {
      const swr = caches.get(range);
      if (swr === undefined) {
        return unavailableChart(mint, range, null, "invalid_range");
      }
      const spec = CHART_SPECS[range];
      try {
        return await swr.get(mint, async (cacheSignal) => {
          const poolAddress = await resolvePool(mint);
          if (poolAddress === null) {
            throw new ChartLoadError("no_pool", null);
          }
          const endpoint = resolveOnchainEndpoint(coingecko, coingeckoKey);
          const params = new URLSearchParams({
            aggregate: String(spec.aggregate),
            limit: String(spec.limit),
            currency: "usd",
            token: mint,
          });
          const url = `${endpoint.baseUrl}/networks/solana/pools/${poolAddress}/ohlcv/${spec.timeframe}?${params.toString()}`;
          const combined =
            signal === undefined ? cacheSignal : AbortSignal.any([signal, cacheSignal]);
          const res = await fetchJsonWithTimeout({
            fetch,
            timers,
            url,
            headers: endpoint.headers,
            timeoutMs,
            signal: combined,
          });
          if (!res.ok) {
            throw new ChartLoadError(res.reason, poolAddress);
          }
          const candles = parseOhlcvCandles(res.json, mint);
          if (candles === null) {
            throw new ChartLoadError("bad_response", poolAddress);
          }
          return {
            mint,
            range,
            poolAddress,
            candles,
            source: "geckoterminal",
            observedAt: clock.now(),
            reason: null,
          };
        });
      } catch (thrown) {
        if (thrown instanceof ChartLoadError) {
          return unavailableChart(mint, range, thrown.poolAddress, thrown.reason);
        }
        return unavailableChart(mint, range, null, "upstream_unavailable");
      }
    },
  };
}
