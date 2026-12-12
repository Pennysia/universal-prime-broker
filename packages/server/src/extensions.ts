/** Composition helper mounting extended backend routes (market, account, alerts, launchpad, perps). */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import { toDecimalString } from "@upb/core/decimal";
import type { Mint, UnixMs, Wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { createSender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, StoredOrder } from "./apis";
import type { AnyRoute } from "./http/types";
import type { RandomFn, SwrCacheFactory } from "./module";
import { createDeliveryTracker, type DeliveryTracker } from "./services/account/delivery";
import { createAccountRoutes, type MarketPriceQuote } from "./services/account/routes";
import { createAlertRoutes } from "./services/alerts/routes";
import { AlertStore } from "./services/alerts/store";
import { loadVapidConfig } from "./services/alerts/vapid";
import { NewTokenFeed } from "./services/launchpad/feed";
import { createLaunchpadRoutes } from "./services/launchpad/routes";
import { createMarketProRoutes } from "./services/market/intelligence-routes";
import { createMarketIntelligenceService } from "./services/market/routes";
import { createJupiterStatsLoader } from "./services/meta/jupiter-stats";
import { viewOf } from "./services/orders/view";
import { createPerpsAccountLoader } from "./services/perps/account";
import { createPerpsOrderRoutes } from "./services/perps/order-routes";
import { createPerpsOrderbookLoader } from "./services/perps/orderbook";
import { createPerpsRoutes } from "./services/perps/routes";
import {
  ALL_PERPS_VENUES,
  type PerpsGuardrailConfig,
  type PerpsVenueId,
} from "./services/perps/types";
import { createPerpsVenueRegistry } from "./services/perps/venues";

const MAX_ORDERS_PER_WALLET = 200;
const DEFAULT_PERPS_VENUES: readonly PerpsVenueId[] = ALL_PERPS_VENUES;
const VALID_PERPS_VENUES: ReadonlySet<string> = new Set<PerpsVenueId>(ALL_PERPS_VENUES);

export interface ObservedOrders {
  readonly store: OrderStore;
  readonly delivery: DeliveryTracker;
  readonly ordersForWallet: (wallet: Wallet, now: UnixMs) => readonly OrderView[];
}

/** Wraps OrderStore to index per-wallet orders and record execution delivery accuracy. */
export function observeOrderStore(inner: OrderStore): ObservedOrders {
  const delivery = createDeliveryTracker();
  const byWallet = new Map<Wallet, Map<string, StoredOrder>>();
  const recorded = new Set<string>();

  const index = (order: StoredOrder) => {
    const bucket = byWallet.get(order.taker) ?? new Map<string, StoredOrder>();
    byWallet.set(order.taker, bucket);
    bucket.set(order.id, order);
    if (bucket.size > MAX_ORDERS_PER_WALLET) {
      const oldest = bucket.keys().next().value;
      if (oldest !== undefined) bucket.delete(oldest);
    }
    if (order.state === "landed" && order.receipt !== null && !recorded.has(order.id)) {
      recorded.add(order.id);
      const quoted = order.offer.out.raw;
      const minOut = order.terms.minOut.raw;
      const slippageBps =
        quoted > 0n && quoted >= minOut ? Number(((quoted - minOut) * 10_000n) / quoted) : 0;
      delivery.record({
        provider: order.offer.provider,
        quotedOutRaw: quoted,
        landedOutRaw: order.receipt.row.stages.landed,
        slippageBps,
        landedAt: order.settledAt ?? order.createdAt,
        sellMint: order.offer.sell.mint,
        buyMint: order.offer.out.mint,
      });
    }
  };

  const store: OrderStore = {
    put(order) {
      inner.put(order);
      index(order);
    },
    get: (id) => inner.get(id),
    findBySignature: (sig) => inner.findBySignature(sig),
    claimSubmit(id, now, signature, signedWire) {
      const res = inner.claimSubmit(id, now, signature, signedWire);
      if (res.ok) index(res.order);
      return res;
    },
    update(id, change) {
      const updated = inner.update(id, change);
      if (updated !== null) index(updated);
      return updated;
    },
    inFlight: () => inner.inFlight(),
  };

  return {
    store,
    delivery,
    ordersForWallet(wallet, now) {
      return [...(byWallet.get(wallet)?.values() ?? [])]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((order) => viewOf(order, now));
    },
  };
}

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
}

export interface MountedExtensions {
  readonly routes: readonly AnyRoute[];
  readonly stop: () => void;
}

export function mountExtensions(input: ExtensionsInput): MountedExtensions {
  const { config, clock, fetch: fetchFn, log, random } = input;
  const { timers, rpc, coingecko, providers, cache } = input;
  const ext = config.extensions;
  const perpsBase = { fetchFn, clock, cache, pacificaApiKey: ext.perps.pacificaApiKey };
  const perpsVenues = createPerpsVenueRegistry({ ...perpsBase, rpc });
  const perpsOrderbook = createPerpsOrderbookLoader(perpsBase);
  const perpsAccount = createPerpsAccountLoader({ ...perpsBase, venues: perpsVenues });
  const cgExtras = coingecko as CoinGecko & Partial<CoinGeckoExtras>;

  const allowedPerpsVenues = ext.perps.allowedVenues.filter((v): v is PerpsVenueId =>
    VALID_PERPS_VENUES.has(v),
  );
  const perpsConfig: PerpsGuardrailConfig = {
    perpsEnabled: ext.perps.enabled,
    allowedVenues: allowedPerpsVenues.length > 0 ? allowedPerpsVenues : DEFAULT_PERPS_VENUES,
    maxLeverage: ext.perps.maxLeverage ?? 20,
    maxNotionalUsd: ext.perps.maxNotionalUsd ?? 100_000,
  };
  const allowedVenueSet = new Set<string>(perpsConfig.allowedVenues);
  const listPerps = (signal?: AbortSignal) =>
    perpsVenues.listAll(signal ?? new AbortController().signal);

  const marketProRoutes = createMarketProRoutes({
    coingecko: cgExtras,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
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
      for (const r of await listPerps(signal)) {
        if (!r.ok || !allowedVenueSet.has(r.venue)) continue;
        for (const m of r.markets) {
          const cap = Math.floor(Math.min(m.maxLeverage, perpsConfig.maxLeverage));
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
    loadL2Book: (symbol, signal) => perpsOrderbook.load(symbol, undefined, signal),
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

  const accountRoutes = createAccountRoutes({
    rpc,
    sender,
    clock,
    random,
    tokens: REVIEWED_TOKENS,
    delivery: input.observedOrders.delivery,
    getWalletOrders: (wallet) => input.observedOrders.ordersForWallet(wallet, clock.now()),
    async getMarketPrices(mints) {
      const map = new Map<Mint, MarketPriceQuote>();
      if (mints.length === 0) return map;
      const prices = await coingecko.shopPrices(mints);
      for (const mint of mints) {
        const obs = prices.get(mint);
        if (obs === undefined || obs === null) continue;
        const usd = Number(toDecimalString(obs.value.value, 18));
        map.set(mint, {
          priceUsd: Number.isFinite(usd) && usd > 0 ? usd : null,
          change24hPct: null,
          observedAt: obs.observedAt,
          source: obs.source.id,
        });
      }
      return map;
    },
  });

  const { vapidPublicKey, vapidPrivateKey, vapidSubject } = ext.alerts;
  const vapid =
    vapidPublicKey !== null && vapidPrivateKey !== null && vapidSubject !== null
      ? loadVapidConfig({
          publicKey: vapidPublicKey,
          privateKey: vapidPrivateKey.reveal(),
          subject: vapidSubject,
        })
      : null;
  const alertRoutes = createAlertRoutes({ store: new AlertStore(), vapid });

  const loadJupStats = createJupiterStatsLoader({
    fetch: fetchFn,
    apiKey: config.providers.jupiter?.key ?? null,
    timers,
  });
  const launchpadFeed = new NewTokenFeed({
    fetchFn,
    clock,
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
  const launchpadRoutes = createLaunchpadRoutes({ feed: launchpadFeed });
  const perpsRoutes = createPerpsRoutes({
    venues: perpsVenues,
    config: perpsConfig,
    orderbook: perpsOrderbook,
    account: perpsAccount,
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

  return {
    routes: [
      ...marketProRoutes,
      ...market.routes,
      ...accountRoutes,
      ...alertRoutes,
      ...launchpadRoutes,
      ...perpsRoutes,
      ...perpsOrderRoutes,
    ],
    stop: () => market.closeStreams(),
  };
}
