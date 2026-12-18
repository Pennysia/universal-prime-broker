/**
 * Composition helper mounting Prime Broker routes onto the API server:
 * - Cross-chain & Solana intent routing (`GET /api/v1/intents/chains`, `GET /api/v1/intents/quote`)
 * - Unified Prime Broker account (`GET /api/v1/account/prime`)
 * - CoinGecko Analyst Pro market endpoints (`derivatives`, `pools/top`, `tokens/:key/top-holders`)
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import { toDecimalString } from "@upb/core/decimal";
import type { Mint, Wallet } from "@upb/core/model/amount";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import type { OrderView } from "@upb/core/model/order";
import type { Clock, FetchFn, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describeSponsorship } from "@upb/solana/tx/gasless/privy-sponsor";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { AnyRoute } from "./http/types";
import type { SwrCacheFactory } from "./module";
import { buildPortfolioView, type MarketPriceQuote } from "./services/account/portfolio";
import { createPrimeAccountRoute, type PrimePerpsAccountLoader } from "./services/account/prime";
import { INTENT_SOLVERS } from "./services/intents/chains";
import { createIntentRoutes } from "./services/intents/routes";
import { createIntentRouter } from "./services/intents/solvers";
import { createAnalystRoutes } from "./services/market/analyst-routes";
import { createMacroRegimeRoute } from "./services/market/macro-regime";
import type { PerpMarketsLoader } from "./services/market/macro-regime-types";
import { createScreenerRoutes } from "./services/market/screener-routes";
import { createTokenCexDepthRoute } from "./services/market/token-cex";
import { createTokenLpRoute } from "./services/market/token-lp";
import { ALL_PERPS_VENUES } from "./services/perps/types";

const MAX_PORTFOLIO_PRICE_AGE_MS = 300_000;

export function makeMarketPriceLookup(
  coingecko: Pick<CoinGecko, "shopPrices">,
): (mints: readonly Mint[]) => Promise<ReadonlyMap<Mint, MarketPriceQuote>> {
  return async (mints) => {
    const map = new Map<Mint, MarketPriceQuote>();
    if (mints.length === 0) return map;
    const prices = await coingecko.shopPrices(mints);
    for (const m of mints) {
      const obs = prices.get(m);
      if (obs === undefined || obs === null) continue;
      const usd = Number(toDecimalString(obs.value.value, 18));
      map.set(m, {
        priceUsd: Number.isFinite(usd) && usd > 0 ? usd : null,
        change24hPct: null,
        observedAt: obs.observedAt,
        source: obs.source.id,
      });
    }
    return map;
  };
}

export interface PrimeExtensionsParams {
  readonly config: Config;
  readonly clock: Clock;
  readonly fetchFn: FetchFn;
  readonly timers: Timers;
  readonly rpc: Rpc;
  readonly coingecko: Partial<CoinGeckoExtras> & Partial<Pick<CoinGecko, "tokenPools">>;
  readonly providers: ProviderRegistry;
  readonly cache: SwrCacheFactory;
  readonly perpsAccount: PrimePerpsAccountLoader;
  readonly getMarketPrices: (
    mints: readonly Mint[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<Mint, MarketPriceQuote>>;
  readonly getWalletOrders: (wallet: Wallet) => readonly OrderView[];
  readonly listPerps?: PerpMarketsLoader;
}

export function mountPrimeExtensions(params: PrimeExtensionsParams): readonly AnyRoute[] {
  const { config, clock, fetchFn, timers, rpc, coingecko, providers, cache } = params;
  const ext = config.extensions;

  const intentRouter = createIntentRouter({
    fetchFn,
    clock,
    timers,
    lifiApiKey: config.providers.lifi?.key ?? null,
    relayApiKey: config.providers.relay?.key ?? null,
    mayanApiKey: ext.intents.mayanApiKey,
  });
  const intentRoutes = createIntentRoutes({
    router: intentRouter,
    fetchFn,
    clock,
    relayApiKey: config.providers.relay?.key ?? null,
  });

  const primeAccountRoute = createPrimeAccountRoute({
    clock,
    perpsAccount: params.perpsAccount,
    loadPortfolio: (owner, signal) =>
      buildPortfolioView({
        owner,
        rpc,
        tokens: REVIEWED_TOKENS,
        getMarketPrices: params.getMarketPrices,
        getWalletOrders: params.getWalletOrders,
        now: clock.now(),
        maxPriceAgeMs: MAX_PORTFOLIO_PRICE_AGE_MS,
        signal,
      }),
    capabilities: () => ({
      spotSourcesEnabled: providers.list().length,
      spotSourcesTotal: PROVIDER_ORDER.length,
      perpsVenuesTotal: ALL_PERPS_VENUES.length,
      intentSolversCount: INTENT_SOLVERS.length,
      sponsorship: describeSponsorship(ext.gasless),
    }),
  });

  const analystRoutes = createAnalystRoutes({
    coingecko,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
  });
  const screenerRoutes = createScreenerRoutes({
    coingecko,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
  });
  const macroRegimeRoute = createMacroRegimeRoute({
    coingecko,
    cache,
    clock,
    ...(params.listPerps === undefined ? {} : { listPerps: params.listPerps }),
  });
  const tokenLpRoute = createTokenLpRoute({
    coingecko,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
  });
  const tokenCexDepthRoute = createTokenCexDepthRoute({
    coingecko,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
  });

  return [
    ...intentRoutes,
    primeAccountRoute,
    ...analystRoutes,
    ...screenerRoutes,
    macroRegimeRoute,
    tokenLpRoute,
    tokenCexDepthRoute,
  ];
}
