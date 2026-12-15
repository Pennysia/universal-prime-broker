/**
 * Composition module for the Launchpad discovery & sniper pipeline:
 * - `NewTokenFeed` routed through `cg.solanaNewPools()` (Pro/Demo/Keyless-aware budget & host)
 * - `GET /api/v1/new-tokens/stream` SSE backed by CoinGecko WS `G4` (`OnchainNewToken`)
 * - Live `$100` USDC executable quote probe on `GET /api/v1/new-tokens/:mint?probe=1`
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { CgWebSocketClient } from "@upb/coingecko/ws";
import type { Mint } from "@upb/core/model/amount";
import type { Clock, FetchFn, Logger, Secret, Timers } from "@upb/core/model/runtime";
import type { ProviderRegistry } from "@upb/sources/types";
import type { AnyRoute } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { NewTokenFeed, type TokenSafetyMetadata } from "./feed";
import type { TokenGateThresholds } from "./gates";
import { createExecutableQuoteProbe, type QuoteProbeFn } from "./quote-probe";
import { createLaunchpadRoutes } from "./routes";
import { createLaunchpadStreamHandler, type LaunchpadStreamHandler } from "./stream";

export interface LaunchpadServiceDeps {
  readonly coingecko: Partial<Pick<CoinGecko, "plan">> &
    Partial<Pick<CoinGeckoExtras, "solanaNewPools" | "ws">>;
  readonly providers?: ProviderRegistry;
  readonly ws?: CgWebSocketClient;
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly cache?: SwrCacheFactory;
  readonly tokensXyzApiKey?: Secret | null;
  readonly enricher?: (
    mints: readonly Mint[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<Mint, TokenSafetyMetadata>>;
  readonly thresholds?: Partial<TokenGateThresholds>;
  readonly stream?: {
    readonly maxClients?: number;
    readonly pollMs?: number;
    readonly heartbeatMs?: number;
    readonly maxLifetimeMs?: number;
  };
}

export interface LaunchpadService {
  readonly feed: NewTokenFeed;
  readonly stream: LaunchpadStreamHandler;
  readonly probeQuote?: QuoteProbeFn;
  readonly routes: readonly AnyRoute[];
  clientCount(): number;
  closeStreams(): void;
}

export function createLaunchpadService(deps: LaunchpadServiceDeps): LaunchpadService {
  const feed = new NewTokenFeed({
    coingecko: deps.coingecko,
    fetchFn: deps.fetchFn,
    clock: deps.clock,
    log: deps.log,
    ...(deps.cache === undefined ? {} : { cache: deps.cache }),
    ...(deps.tokensXyzApiKey === undefined ? {} : { tokensXyzApiKey: deps.tokensXyzApiKey }),
    ...(deps.enricher === undefined ? {} : { enricher: deps.enricher }),
    ...(deps.thresholds === undefined ? {} : { thresholds: deps.thresholds }),
  });

  const ws = deps.ws ?? deps.coingecko.ws;
  const stream = createLaunchpadStreamHandler({
    feed,
    ...(ws === undefined ? {} : { ws }),
    clock: deps.clock,
    timers: deps.timers,
    log: deps.log,
    ...(deps.thresholds === undefined ? {} : { thresholds: deps.thresholds }),
    ...(deps.stream?.maxClients === undefined ? {} : { maxClients: deps.stream.maxClients }),
    ...(deps.stream?.pollMs === undefined ? {} : { pollMs: deps.stream.pollMs }),
    ...(deps.stream?.heartbeatMs === undefined ? {} : { heartbeatMs: deps.stream.heartbeatMs }),
    ...(deps.stream?.maxLifetimeMs === undefined
      ? {}
      : { maxLifetimeMs: deps.stream.maxLifetimeMs }),
  });

  const probeQuote =
    deps.providers === undefined
      ? undefined
      : createExecutableQuoteProbe({
          providers: deps.providers,
          fetchFn: deps.fetchFn,
          clock: deps.clock,
          timers: deps.timers,
          log: deps.log,
        });

  const routes = createLaunchpadRoutes({
    feed,
    stream,
    ...(probeQuote === undefined ? {} : { probeQuote }),
  });

  return {
    feed,
    stream,
    ...(probeQuote === undefined ? {} : { probeQuote }),
    routes,
    clientCount: () => stream.clientCount(),
    closeStreams: () => stream.closeAll(),
  };
}
