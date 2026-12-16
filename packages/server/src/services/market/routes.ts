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
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import type { Clock, FetchFn, Logger, Secret, SecretUrl, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { ProviderRegistry } from "@upb/sources/types";
import { json } from "../../http/respond";
import type { AnyRoute, Ctx, Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { createChartLoader, type ScopedTokenChartResponse } from "./chart";
import { createDepthLoader } from "./depth";
import { createHoldersLoader } from "./holders";
import { createTokenOrderbookLoader, type ExternalL2Loader, resolvePerpSymbol } from "./orderbook";
import { createPoolsService, type ScopedTokenTradesResponse } from "./pools";
import {
  type ChartQuery,
  chartQuerySchema,
  requireMintParam,
  type TradesQuery,
  tradesQuerySchema,
} from "./routes-schemas";
import { createStreamHandler } from "./stream";
import type {
  OrderbookResponse,
  StreamMarketEvent,
  TokenDepthResponse,
  TokenHoldersResponse,
  TokenPoolsResponse,
} from "./types";

export type { ChartQuery, TradesQuery };

export interface MarketIntelligenceDeps {
  coingecko: Pick<CoinGecko, "plan" | "tokenPools" | "shopPrices"> &
    Partial<Pick<CoinGeckoExtras, "marketChart" | "solanaTokenOhlcv" | "solanaTokenTrades" | "ws">>;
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
  streamL2Book?: (
    ctx: Pick<Ctx<unknown, unknown>, "req" | "signal">,
    mint: Mint,
    symbol: string,
  ) => Response;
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
    ...(deps.coingecko.ws === undefined ? {} : { ws: deps.coingecko.ws }),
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

  const chartRoute: Route<ChartQuery, unknown, ScopedTokenChartResponse> = {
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
        scope: ctx.query.scope,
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

  const tradesRoute: Route<TradesQuery, unknown, ScopedTokenTradesResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/trades",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: tradesQuerySchema,
    cache: { maxAgeS: 30, swrS: 60 },
    deadlineMs: 10_000,
    async handler(ctx) {
      return pools.trades(requireMintParam(ctx.params), {
        scope: ctx.query.scope,
        signal: ctx.signal,
      });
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
    cache: { maxAgeS: 1, swrS: 3 },
    deadlineMs: 8_000,
    async handler(ctx) {
      const data = await orderbook.load(requireMintParam(ctx.params), ctx.signal);
      if (data.source === null) {
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const tokenByMint = new Map((deps.tokens ?? REVIEWED_TOKENS).map((t) => [t.mint, t]));
  const sseEncoder = new TextEncoder();
  const orderbookStreamRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: "/api/v1/tokens/:mint/orderbook/stream",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const targetMint = requireMintParam(ctx.params);
      const token = tokenByMint.get(targetMint) ?? null;
      const perpSymbol = resolvePerpSymbol(token?.symbol ?? null);
      if (perpSymbol !== null && deps.streamL2Book !== undefined) {
        return deps.streamL2Book(ctx, targetMint, perpSymbol);
      }
      const snapshot = await orderbook.load(targetMint, ctx.signal);
      const payload = `event: book\ndata: ${JSON.stringify(snapshot)}\n\nevent: done\ndata: {"mode":"${snapshot.mode}"}\n\n`;
      return new Response(sseEncoder.encode(payload), {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
        },
      });
    },
  };

  const routes: readonly AnyRoute[] = [
    chartRoute,
    poolsRoute,
    tradesRoute,
    holdersRoute,
    depthRoute,
    orderbookRoute,
    orderbookStreamRoute,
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
