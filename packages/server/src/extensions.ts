/** Composition helper mounting extended backend routes (market, account, alerts, launchpad, perps). */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import type { Wallet } from "@upb/core/model/amount";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { createSender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import { type ObservedOrders, observeOrderStore } from "./extensions-orders";
import { makeMarketPriceLookup, mountPrimeExtensions } from "./extensions-prime";
import type { AnyRoute } from "./http/types";
import { createRuntimeAdminConfig, type RuntimeAdminConfig } from "./infra/ops/runtime-config";
import type { RandomFn, SwrCacheFactory } from "./module";
import { createAccountRoutes } from "./services/account/routes";
import { createCoinGeckoWebhookRoutes } from "./services/alerts/coingecko-webhook";
import { createAlertRoutes } from "./services/alerts/routes";
import { AlertStore } from "./services/alerts/store";
import { loadVapidConfig } from "./services/alerts/vapid";
import { createLaunchpadService } from "./services/launchpad/module";
import { createCoinHistoryRoutes } from "./services/market/coin-history";
import { createDiscoveryRoutes } from "./services/market/discovery-routes";
import { createInstitutionalRoutes } from "./services/market/institutional-routes";
import { createMarketProRoutes } from "./services/market/intelligence-routes";
import { createMarketIntelligenceService } from "./services/market/routes";
import { createJupiterStatsLoader } from "./services/meta/jupiter-stats";
import { createPerpsAccountLoader } from "./services/perps/account";
import { createPerpsOrderbookHub } from "./services/perps/book-hub";
import { createPerpsBookStreamService } from "./services/perps/book-stream";
import { createLivePerpsConfig } from "./services/perps/module";
import { createPerpsOrderRoutes } from "./services/perps/order-routes";
import { createPerpsOrderbookLoader, type L2PerpsVenueId } from "./services/perps/orderbook";
import { createPerpsPreviewStreamService } from "./services/perps/preview-stream";
import { createPerpsRoutes } from "./services/perps/routes";
import { L2_PERPS_VENUES } from "./services/perps/types";
import { createPerpsVenueRegistry, PUBLIC_MAINNET_RPC_URL } from "./services/perps/venues";

export { type ObservedOrders, observeOrderStore };

export interface ExtensionsInput {
  readonly config: Config;
  readonly clock: Clock;
  readonly fetch: FetchFn;
  readonly log: Logger;
  readonly random: RandomFn;
  readonly timers: Timers;
  readonly rpc: Rpc;
  readonly coingecko: CoinGecko;
  readonly providers: ProviderRegistry;
  readonly cache: SwrCacheFactory;
  readonly observedOrders: ObservedOrders;
  readonly runtimeConfig?: RuntimeAdminConfig;
}

export interface MountedExtensions {
  readonly routes: readonly AnyRoute[];
  readonly stop: () => void;
}

export function mountExtensions(input: ExtensionsInput): MountedExtensions {
  const { config, clock, fetch: fetchFn, log, random } = input;
  const { timers, rpc, coingecko, providers, cache } = input;
  const ext = config.extensions;
  const liveAdmin = input.runtimeConfig ?? createRuntimeAdminConfig(config, { persistPath: null });
  const perpsConfig = createLivePerpsConfig(liveAdmin);
  const getAllowedL2 = (): readonly L2PerpsVenueId[] => {
    if (!perpsConfig.perpsEnabled) return [];
    const allowed = new Set<string>(perpsConfig.allowedVenues);
    return L2_PERPS_VENUES.filter((v) => allowed.has(v));
  };
  const perpsBase = { fetchFn, clock, cache, pacificaApiKey: ext.perps.pacificaApiKey };
  const perpsVenues = createPerpsVenueRegistry({ ...perpsBase, rpc });
  const bookDeps = { clock, timers, log, getAllowedVenues: getAllowedL2 };
  const perpsBookHub = createPerpsOrderbookHub(bookDeps);
  const perpsOrderbook = createPerpsOrderbookLoader({
    ...perpsBase,
    getAllowedVenues: getAllowedL2,
    getLiveSnapshot: (sym, venue) => perpsBookHub.snapshot(sym, venue),
    getLiveVenueBook: (sym, venue) => perpsBookHub.venueBook(sym, venue),
  });
  const perpsBookStream = createPerpsBookStreamService({
    ...bookDeps,
    hub: perpsBookHub,
    loader: perpsOrderbook,
  });
  const perpsAccount = createPerpsAccountLoader({
    ...perpsBase,
    venues: perpsVenues,
    rpc,
    fallbackRpcUrl: PUBLIC_MAINNET_RPC_URL,
  });
  const cgExtras = coingecko as CoinGecko & Partial<CoinGeckoExtras>;
  const listPerps = (signal?: AbortSignal) =>
    !perpsConfig.perpsEnabled || perpsConfig.allowedVenues.length === 0
      ? Promise.resolve([])
      : perpsVenues.listAll(signal ?? new AbortController().signal, perpsConfig.allowedVenues);

  const marketProRoutes = createMarketProRoutes({
    coingecko: cgExtras,
    cache,
    clock,
    fetch: fetchFn,
    tokens: REVIEWED_TOKENS,
    tokensXyzApiKey: ext.launchpad.tokensXyzApiKey,
    async getPerpVenues(signal) {
      const map = new Map<string, string[]>();
      for (const r of await listPerps(signal)) {
        if (!r.ok) continue;
        for (const m of r.markets) {
          const list = map.get(m.symbol) ?? [];
          if (!list.includes(r.venue)) list.push(r.venue);
          map.set(m.symbol, list);
        }
      }
      return map;
    },
    async getPerpMaxLeverage(signal) {
      const map = new Map<string, number>();
      const allowedVenueSet = new Set<string>(perpsConfig.allowedVenues);
      const maxLev = perpsConfig.maxLeverage;
      for (const r of await listPerps(signal)) {
        if (!r.ok || !allowedVenueSet.has(r.venue)) continue;
        for (const m of r.markets) {
          const cap = Math.floor(maxLev === null ? m.maxLeverage : Math.min(m.maxLeverage, maxLev));
          if (!Number.isFinite(cap) || cap < 2) continue;
          const sym = m.symbol.trim().toUpperCase();
          map.set(sym, Math.max(map.get(sym) ?? 0, cap));
        }
      }
      return map;
    },
  });

  const market = createMarketIntelligenceService({
    coingecko: cgExtras,
    coingeckoKey: config.coingecko.key,
    providers,
    rpcUrl: config.solana.rpcUrl,
    fetch: fetchFn,
    cache,
    clock,
    timers,
    log,
    tokens: REVIEWED_TOKENS,
    loadL2Book: (symbol, signal, venue) =>
      perpsOrderbook.load(symbol, venue as L2PerpsVenueId | undefined, signal),
    streamL2Book: (ctx, targetMint, symbol, venue) =>
      perpsBookStream.stream(ctx, {
        symbol,
        venue: venue as L2PerpsVenueId | undefined,
        mint: targetMint,
      }),
    async resolveCoingeckoId(targetMint) {
      if (cgExtras.solanaPlatformIndex === undefined) return null;
      const idx = await cgExtras.solanaPlatformIndex("interactive").catch(() => null);
      return idx?.ok ? (idx.value.byMint.get(targetMint)?.id ?? null) : null;
    },
  });

  const sender =
    config.solana.senderUrl === null
      ? null
      : createSender({ url: config.solana.senderUrl, fetch: fetchFn, clock, log, timers });

  const getWalletOrders = (wallet: Wallet) =>
    input.observedOrders.ordersForWallet(wallet, clock.now());
  const getMarketPrices = makeMarketPriceLookup(coingecko);
  const listPerpMarkets = async (signal?: AbortSignal) =>
    (await listPerps(signal)).flatMap((r) => (r.ok ? r.markets : []));
  const accountRoutes = createAccountRoutes({
    rpc,
    sender,
    clock,
    random,
    tokens: REVIEWED_TOKENS,
    delivery: input.observedOrders.delivery,
    getWalletOrders,
    getMarketPrices,
    coingecko: cgExtras,
    cache,
    fetch: fetchFn,
    listPerpMarkets,
  });

  const { vapidPublicKey, vapidPrivateKey, vapidSubject } = ext.alerts;
  const vapid =
    vapidPublicKey && vapidPrivateKey && vapidSubject
      ? loadVapidConfig({
          publicKey: vapidPublicKey,
          privateKey: vapidPrivateKey.reveal(),
          subject: vapidSubject,
        })
      : null;
  const alertStore = new AlertStore();
  const alertRoutes = createAlertRoutes({ store: alertStore, vapid });
  const webhookRoutes = createCoinGeckoWebhookRoutes({
    store: alertStore,
    vapid,
    webhookSecret: config.coingecko.webhookSecret ?? null,
    fetch: fetchFn,
    tokens: REVIEWED_TOKENS,
  });
  const cgBase = { coingecko: cgExtras, cache, clock, tokens: REVIEWED_TOKENS };
  const coinHistoryRoutes = createCoinHistoryRoutes(cgBase);
  const institutionalRoutes = createInstitutionalRoutes({ ...cgBase, listPerpMarkets });
  const discoveryRoutes = createDiscoveryRoutes(cgBase);

  const loadJupStats = createJupiterStatsLoader({
    fetch: fetchFn,
    apiKey: config.providers.jupiter?.key ?? null,
    timers,
  });
  const launchpad = createLaunchpadService({
    coingecko: cgExtras,
    providers,
    fetchFn,
    clock,
    timers,
    log,
    cache,
    tokensXyzApiKey: ext.launchpad.tokensXyzApiKey,
    async enricher(mints, signal) {
      const stats = await loadJupStats(mints, signal);
      return new Map(
        mints.map((m) => {
          const s = stats.get(m);
          return [m, { holders: s?.holders ?? null, liquidityUsd: s?.liquidityUsd ?? null }];
        }),
      );
    },
  });
  const perpsPreviewStream = createPerpsPreviewStreamService({
    venues: perpsVenues,
    config: perpsConfig,
    bookHub: perpsBookHub,
    ...(cgExtras.derivatives === undefined ? {} : { derivatives: cgExtras.derivatives }),
    clock,
    timers,
    log,
  });
  const perpsRoutes = createPerpsRoutes({
    venues: perpsVenues,
    config: perpsConfig,
    orderbook: perpsOrderbook,
    bookHub: perpsBookHub,
    bookStream: perpsBookStream,
    previewStream: perpsPreviewStream,
    account: perpsAccount,
    ...(cgExtras.derivatives === undefined ? {} : { derivatives: cgExtras.derivatives }),
  });
  const perpsOrderRoutes = createPerpsOrderRoutes({
    venues: perpsVenues,
    config: perpsConfig,
    rpc,
    sender,
    fetchFn,
    clock,
    log,
    random,
    pacificaApiKey: ext.perps.pacificaApiKey,
  });

  const primeRoutes = mountPrimeExtensions({
    ...input,
    fetchFn,
    coingecko: cgExtras,
    perpsAccount,
    getMarketPrices,
    getWalletOrders,
    listPerps,
  });

  return {
    routes: [
      ...marketProRoutes,
      ...market.routes,
      ...accountRoutes,
      ...alertRoutes,
      ...webhookRoutes,
      ...coinHistoryRoutes,
      ...institutionalRoutes,
      ...discoveryRoutes,
      ...launchpad.routes,
      ...perpsRoutes,
      ...perpsOrderRoutes,
      ...primeRoutes,
    ],
    stop: () => {
      market.closeStreams();
      launchpad.closeStreams();
      perpsBookStream.closeAll();
      perpsPreviewStream.closeAll();
      perpsBookHub.stop();
    },
  };
}
