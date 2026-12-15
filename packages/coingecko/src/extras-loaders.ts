/**
 * Internal wiring for `CoinGeckoExtras` endpoint loaders (extracted from `client.ts` to keep
 * every source module compact and below the 300-LOC rule). Applies plan gates consistently:
 * Analyst+ loaders fail closed with `plan_error` without spending a call on keyless/demo.
 */
import type { Clock, Logger, Secret, Timers } from "@upb/core/model/runtime";
import type { CgCall } from "./call";
import {
  createCoinNewsLoader,
  createMarketNewsFeedLoader,
  createNewCoinsListLoader,
} from "./endpoints/calendar-feed";
import { createCoinProfileLoader } from "./endpoints/coin-profile";
import { createDerivativesLoader } from "./endpoints/derivatives";
import { createHoldersChartLoader } from "./endpoints/holders-chart";
import {
  createDefiLoader,
  createGlobalLoader,
  createTopMoversLoader,
  createTrendingLoader,
} from "./endpoints/intelligence";
import {
  createCategoriesLoader,
  createGuidesLoader,
  createNewsLoader,
  createTrendingPoolsLoader,
} from "./endpoints/intelligence-feed";
import { createLiquidityEventsLoader } from "./endpoints/liquidity-events";
import {
  createFearGreedChartLoader,
  createGlobalMarketCapChartLoader,
  createMarketInsightsLoader,
} from "./endpoints/macro-insights";
import { createMarketChartLoader } from "./endpoints/market-chart";
import { createCategoryMarketsLoader } from "./endpoints/market-health";
import { createMarketsLoader } from "./endpoints/markets";
import { createNewPoolsLoader } from "./endpoints/new-pools";
import { createSolanaPoolsMegafilterLoader } from "./endpoints/pools-megafilter";
import { createSolanaPoolScreenerLoader } from "./endpoints/pools-screener";
import {
  createSolanaEcosystemLoader,
  createSolanaPlatformIndexLoader,
} from "./endpoints/solana-universe";
import { createSupplyBreakdownLoader } from "./endpoints/supply-breakdown";
import { createCoinTickersLoader } from "./endpoints/tickers";
import { createSolanaTokenInfoLoader } from "./endpoints/token-info";
import { createTokenOhlcvLoader, createTokenTradesLoader } from "./endpoints/token-market";
import { createTopHoldersLoader } from "./endpoints/top-holders";
import { createTopTradersLoader } from "./endpoints/top-traders";
import { createTradesLoader } from "./endpoints/trades";
import {
  createWalletBalancesLoader,
  createWalletPnlLoader,
  createWalletTransfersLoader,
} from "./endpoints/wallet-intel";
import { createWalletTradesLoader } from "./endpoints/wallet-trades";
import type { CoinGeckoExtras } from "./extras";
import type { PlanProfile, PlanState } from "./types";
import { createCgWebSocket, type WsFactory } from "./ws";

export interface ExtrasLoaderDeps {
  call: CgCall;
  largeCall: CgCall;
  clock: Clock;
  timers: Timers;
  log: Logger;
  key: Secret | null;
  plan(): PlanState;
  profile(): PlanProfile | null;
  wsFactory?: WsFactory;
}

const PLAN_ERR = Object.freeze({ ok: false, reason: "plan_error", retryAt: null } as const);

export function createExtrasLoaders(deps: ExtrasLoaderDeps): CoinGeckoExtras {
  const { call, largeCall, clock, profile } = deps;
  const isAnalyst = () => profile()?.id === "analyst";
  const isDemoPlus = () => {
    const id = profile()?.id;
    return id === "demo" || id === "analyst";
  };

  const trades = createTradesLoader(call, clock);
  const walletTrades = createWalletTradesLoader(call);
  const markets = createMarketsLoader(call, clock);
  const categoryMarkets = createCategoryMarketsLoader(call, clock);
  const marketChart = createMarketChartLoader(call, clock);
  const globalMarket = createGlobalLoader(call, clock);
  const defiMarket = createDefiLoader(call, clock);
  const trending = createTrendingLoader(call, clock);
  const topMovers = createTopMoversLoader(call, clock);
  const categories = createCategoriesLoader(call, clock);
  const news = createNewsLoader(call, clock);
  const coinNews = createCoinNewsLoader(call, clock);
  const marketNewsFeed = createMarketNewsFeedLoader(call, clock);
  const newCoinsList = createNewCoinsListLoader(call, clock);
  const guides = createGuidesLoader(call, clock);
  const trendingSolanaPools = createTrendingPoolsLoader(call, clock);
  const solanaNewPools = createNewPoolsLoader(call, clock);
  const coinProfile = createCoinProfileLoader(call, clock);
  const rawTickers = createCoinTickersLoader(call, clock);
  const rawSupplyBreakdown = createSupplyBreakdownLoader(call, clock);
  const derivatives = createDerivativesLoader(call, clock);
  const solanaTopHolders = createTopHoldersLoader(call, clock);
  const rawTopTraders = createTopTradersLoader(call, clock);
  const rawHoldersChart = createHoldersChartLoader(call, clock);
  const solanaTopPools = createSolanaPoolsMegafilterLoader(call, clock);
  const solanaPoolScreener = createSolanaPoolScreenerLoader(call, clock);
  const solanaTokenInfo = createSolanaTokenInfoLoader(call, clock);
  const solanaPlatformIndex = createSolanaPlatformIndexLoader(largeCall, clock);
  const solanaEcosystem = createSolanaEcosystemLoader(call, clock);

  const rawLiqEvents = createLiquidityEventsLoader(call, clock);
  const rawTokenOhlcv = createTokenOhlcvLoader(call, clock);
  const rawTokenTrades = createTokenTradesLoader(call, clock);
  const rawWalletPnl = createWalletPnlLoader(call, clock);
  const rawWalletBalances = createWalletBalancesLoader(call, clock);
  const rawWalletTransfers = createWalletTransfersLoader(call, clock);
  const rawMarketInsights = createMarketInsightsLoader(call, clock);
  const rawFearGreed = createFearGreedChartLoader(call, clock);
  const rawGlobalMcap = createGlobalMarketCapChartLoader(call, clock);

  const ws = createCgWebSocket({
    key: deps.key,
    plan: deps.plan,
    clock,
    timers: deps.timers,
    log: deps.log,
    ...(deps.wsFactory !== undefined ? { createSocket: deps.wsFactory } : {}),
  });

  return {
    poolTrades: (q, p) => trades(q, p),
    walletTrades: (q, p) => (isAnalyst() ? walletTrades(q, p) : Promise.resolve(PLAN_ERR)),
    coinMarkets: (ids, p) => markets(ids, p),
    categoryMarkets: (q, p) => categoryMarkets(q, p),
    marketChart: (id, d, p) => marketChart(id, d, p),
    globalMarket: (p) => globalMarket(p),
    defiMarket: (p) => defiMarket(p),
    trending: (p) => trending(p),
    topMovers: (p) => topMovers(p),
    categories: (p) => categories(p),
    news: (p) => news(p),
    coinNews: (id, p) => coinNews(id, p),
    marketNewsFeed: (p) => marketNewsFeed(p),
    newCoinsList: (p) => newCoinsList(p),
    guides: (p) => guides(p),
    trendingSolanaPools: (p) => trendingSolanaPools(p),
    solanaNewPools: (p, page) => solanaNewPools(p, page),
    coinProfile: (id, p) => coinProfile(id, p),
    coinTickers: (id, p) => (isDemoPlus() ? rawTickers(id, p) : Promise.resolve(PLAN_ERR)),
    coinSupplyBreakdown: (id, p) =>
      isAnalyst() ? rawSupplyBreakdown(id, p) : Promise.resolve(PLAN_ERR),
    solanaPlatformIndex: (p) => solanaPlatformIndex(p),
    solanaEcosystem: (p) => solanaEcosystem(p),
    derivatives,
    solanaTopHolders,
    solanaTopTraders: {
      load: (m, p) => (isAnalyst() ? rawTopTraders.load(m, p) : Promise.resolve(PLAN_ERR)),
    },
    solanaHoldersChart: {
      load: (m, d, p) => (isAnalyst() ? rawHoldersChart.load(m, d, p) : Promise.resolve(PLAN_ERR)),
    },
    solanaTopPools,
    solanaPoolScreener,
    solanaTokenInfo,
    solanaPoolLiquidityEvents: (pool, p) =>
      isAnalyst() ? rawLiqEvents(pool, p) : Promise.resolve(PLAN_ERR),
    solanaTokenOhlcv: (m, tf, agg, p) =>
      isAnalyst() ? rawTokenOhlcv(m, tf, agg, p) : Promise.resolve(PLAN_ERR),
    solanaTokenTrades: (m, p) => (isAnalyst() ? rawTokenTrades(m, p) : Promise.resolve(PLAN_ERR)),
    solanaWalletPnl: (addr, p) => (isAnalyst() ? rawWalletPnl(addr, p) : Promise.resolve(PLAN_ERR)),
    solanaWalletBalances: (addr, p) =>
      isAnalyst() ? rawWalletBalances(addr, p) : Promise.resolve(PLAN_ERR),
    solanaWalletTransfers: (addr, p) =>
      isAnalyst() ? rawWalletTransfers(addr, p) : Promise.resolve(PLAN_ERR),
    marketInsights: (p) => (isAnalyst() ? rawMarketInsights(p) : Promise.resolve(PLAN_ERR)),
    globalFearGreedChart: (d, p) => (isAnalyst() ? rawFearGreed(d, p) : Promise.resolve(PLAN_ERR)),
    globalMarketCapChart: (d, p) => (isAnalyst() ? rawGlobalMcap(d, p) : Promise.resolve(PLAN_ERR)),
    ws,
  };
}
