/**
 * Route assembly for the market & token intelligence APIs:
 * - GET /api/v1/tokens/:mint/chart (?range=1H|1D|1W|1M|1Y|ALL&metric=price|mcap)
 * - GET /api/v1/tokens/:mint/pools
 * - GET /api/v1/tokens/:mint/trades
 * - GET /api/v1/tokens/:mint/holders
 * - GET /api/v1/tokens/:mint/depth
 * - GET /api/v1/tokens/:mint/orderbook
 * - GET /api/v1/stream (?mints=...)
 * Every route declares `access: "public"` and validates path/query parameters strictly.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { isAddress, type Mint, type TokenInfo, mint as toMint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger, Secret, SecretUrl, Timers } from "@upb/core/model/runtime";
import type { ProviderRegistry } from "@upb/sources/types";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { createChartLoader } from "./chart";
import { createDepthLoader } from "./depth";
import { createHoldersLoader } from "./holders";
import { createTokenOrderbookLoader, type ExternalL2Loader } from "./orderbook";
import { createPoolsService } from "./pools";
import { createStreamHandler } from "./stream";
import {
  type ChartMetric,
  type ChartRange,
  isChartRange,
  type OrderbookResponse,
  type StreamMarketEvent,
  type TokenChartResponse,
  type TokenDepthResponse,
  type TokenHoldersResponse,
  type TokenPoolsResponse,
  type TokenTradesResponse,
} from "./types";

export interface ChartQuery {
  range: ChartRange;
  metric: ChartMetric;
}

const chartQuerySchema: Schema<ChartQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "range" && key !== "metric") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawRange = record["range"];
    const range: ChartRange = rawRange === undefined ? "1D" : (rawRange as ChartRange);
    if (rawRange !== undefined && !isChartRange(rawRange)) {
      return { ok: false, issues: ["range must be one of 1H, 1D, 1W, 1M, 1Y, ALL"] };
    }
    const rawMetric = record["metric"];
    if (rawMetric !== undefined && rawMetric !== "price" && rawMetric !== "mcap") {
      return { ok: false, issues: ["metric must be price or mcap"] };
    }
    const metric: ChartMetric = rawMetric === "mcap" ? "mcap" : "price";
    return { ok: true, value: { range, metric } };
  },
};

function requireMintParam(params: Readonly<Record<string, string>>): Mint {
  const rawMint = params["mint"];
  if (rawMint === undefined || !isAddress(rawMint)) {
    throw new ApiError("bad_request", "invalid token mint address", { reason: "mint" });
  }
  return toMint(rawMint);
}

export interface MarketIntelligenceDeps {
  coingecko: Pick<CoinGecko, "plan" | "tokenPools" | "shopPrices"> &
    Partial<Pick<CoinGeckoExtras, "marketChart">>;
  coingeckoKey?: Secret | null;
  providers: ProviderRegistry;
  rpcUrl: SecretUrl;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  log: Logger;
  tokens?: readonly TokenInfo[];
  loadL2Book?: ExternalL2Loader;
  resolveCoingeckoId?: (mint: Mint) => Promise<string | null>;
  upstreamTimeoutMs?: number;
  stream?: {
    loadMarket?: (mints: readonly Mint[]) => Promise<StreamMarketEvent>;
    maxClients?: number;
    broadcastMs?: number;
    heartbeatMs?: number;
    maxLifetimeMs?: number;
  };
}

export interface MarketIntelligenceService {
  routes: readonly AnyRoute[];
  clientCount(): number;
  closeStreams(): void;
}

export function createMarketIntelligenceService(
  deps: MarketIntelligenceDeps,
): MarketIntelligenceService {
  const chart = createChartLoader({
    coingecko: deps.coingecko,
    ...(deps.coingeckoKey === undefined ? {} : { coingeckoKey: deps.coingeckoKey }),
    fetch: deps.fetch,
    cache: deps.cache,
    clock: deps.clock,
    timers: deps.timers,
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
    ...(deps.resolveCoingeckoId === undefined
      ? {}
      : { resolveCoingeckoId: deps.resolveCoingeckoId }),
    ...(deps.upstreamTimeoutMs === undefined ? {} : { timeoutMs: deps.upstreamTimeoutMs }),
  });

  const pools = createPoolsService({
    coingecko: deps.coingecko,
    ...(deps.coingeckoKey === undefined ? {} : { coingeckoKey: deps.coingeckoKey }),
    fetch: deps.fetch,
    cache: deps.cache,
    clock: deps.clock,
    timers: deps.timers,
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
    ...(deps.resolveCoingeckoId === undefined
      ? {}
      : { resolveCoingeckoId: deps.resolveCoingeckoId }),
    ...(deps.upstreamTimeoutMs === undefined ? {} : { timeoutMs: deps.upstreamTimeoutMs }),
  });

  const holders = createHoldersLoader({
    rpcUrl: deps.rpcUrl,
    fetch: deps.fetch,
    cache: deps.cache,
    clock: deps.clock,
    timers: deps.timers,
    ...(deps.upstreamTimeoutMs === undefined ? {} : { timeoutMs: deps.upstreamTimeoutMs }),
  });

  const depth = createDepthLoader({
    providers: deps.providers,
    coingecko: deps.coingecko,
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
    fetch: deps.fetch,
    cache: deps.cache,
    clock: deps.clock,
    timers: deps.timers,
    log: deps.log,
    ...(deps.upstreamTimeoutMs === undefined ? {} : { timeoutMs: deps.upstreamTimeoutMs }),
  });

  const orderbook = createTokenOrderbookLoader({
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
    ...(deps.loadL2Book === undefined ? {} : { loadL2Book: deps.loadL2Book }),
    depth,
  });

  const stream = createStreamHandler({
    coingecko: deps.coingecko,
    clock: deps.clock,
    timers: deps.timers,
    log: deps.log,
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
    ...(deps.stream?.loadMarket === undefined ? {} : { loadMarket: deps.stream.loadMarket }),
    ...(deps.stream?.maxClients === undefined ? {} : { maxClients: deps.stream.maxClients }),
    ...(deps.stream?.broadcastMs === undefined ? {} : { broadcastMs: deps.stream.broadcastMs }),
    ...(deps.stream?.heartbeatMs === undefined ? {} : { heartbeatMs: deps.stream.heartbeatMs }),
    ...(deps.stream?.maxLifetimeMs === undefined
      ? {}
      : { maxLifetimeMs: deps.stream.maxLifetimeMs }),
  });

  const chartRoute: Route<ChartQuery, unknown, TokenChartResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/chart",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: chartQuerySchema,
    cache: { maxAgeS: 30, swrS: 120 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const targetMint = requireMintParam(ctx.params);
      const data = await chart.load(targetMint, ctx.query.range, {
        metric: ctx.query.metric,
        signal: ctx.signal,
      });
      if (data.source === null) {
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const poolsRoute: Route<unknown, unknown, TokenPoolsResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/pools",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 300 },
    deadlineMs: 10_000,
    async handler(ctx) {
      return pools.pools(requireMintParam(ctx.params), ctx.signal);
    },
  };

  const tradesRoute: Route<unknown, unknown, TokenTradesResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/trades",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 30, swrS: 60 },
    deadlineMs: 10_000,
    async handler(ctx) {
      return pools.trades(requireMintParam(ctx.params), ctx.signal);
    },
  };

  const holdersRoute: Route<unknown, unknown, TokenHoldersResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/holders",
    access: "public",
    limit: { perClient: { perMinute: 30, burst: 10 } },
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      return holders.load(requireMintParam(ctx.params), ctx.signal);
    },
  };

  const depthRoute: Route<unknown, unknown, TokenDepthResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/depth",
    access: "public",
    limit: { perClient: { perMinute: 30, burst: 10 } },
    cache: { maxAgeS: 15, swrS: 30 },
    deadlineMs: 12_000,
    async handler(ctx) {
      const data = await depth.load(requireMintParam(ctx.params), ctx.signal);
      if (!data.tiers.some((tier) => tier.available)) {
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const orderbookRoute: Route<unknown, unknown, OrderbookResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/orderbook",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 3, swrS: 10 },
    deadlineMs: 8_000,
    async handler(ctx) {
      const data = await orderbook.load(requireMintParam(ctx.params), ctx.signal);
      if (data.source === null) {
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const routes: readonly AnyRoute[] = [
    chartRoute,
    poolsRoute,
    tradesRoute,
    holdersRoute,
    depthRoute,
    orderbookRoute,
    stream.route,
  ];

  return {
    routes,
    clientCount: () => stream.clientCount(),
    closeStreams: () => stream.closeAll(),
  };
}

export function createMarketIntelligenceRoutes(deps: MarketIntelligenceDeps): readonly AnyRoute[] {
  return createMarketIntelligenceService(deps).routes;
}
