/**
 * The one CoinGecko client (design 4.3): it resolves the plan at start, then wires the budget,
 * the HTTP helper, the caches, the Shop price service and priceFill behind the CoinGecko
 * interface. Counters per host (calls, 429s, errors, minute and day remaining) feed
 * /internal/status and are logged every 60 s.
 */
import type { PlanId } from "@upb/core/model/report";
import type { Clock, FetchFn, Logger, Secret, TimerHandle, Timers } from "@upb/core/model/runtime";
import { attributionFor } from "./attribution";
import { type Budget, createBudget } from "./budget";
import { type CgCallResult, createCall } from "./call";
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
import { createMarketChartLoader } from "./endpoints/market-chart";
import { createCategoryMarketsLoader } from "./endpoints/market-health";
import { createMarketsLoader } from "./endpoints/markets";
import { createPoolsLoader } from "./endpoints/pools";
import { createSolanaPoolsMegafilterLoader } from "./endpoints/pools-megafilter";
import { createSolanaPoolScreenerLoader } from "./endpoints/pools-screener";
import {
  createSolanaEcosystemLoader,
  createSolanaPlatformIndexLoader,
} from "./endpoints/solana-universe";
import { createSupplyBreakdownLoader } from "./endpoints/supply-breakdown";
import { createSolanaTokenInfoLoader } from "./endpoints/token-info";
import { createTopHoldersLoader } from "./endpoints/top-holders";
import { createTopTradersLoader } from "./endpoints/top-traders";
import { createTradesLoader } from "./endpoints/trades";
import { createWalletTradesLoader } from "./endpoints/wallet-trades";
import type { CoinGeckoExtras } from "./extras";
import { createLargeCall } from "./large-call";
import { bucketOf, withoutSecondCandles } from "./plan";
import { createPriceService } from "./price-service";
import { createCandleLoader } from "./reference/finality";
import { priceFill } from "./reference/price-fill";
import { createPlanResolver } from "./resolve";
import type { CgCounters, CgHost, CoinGecko, PlanProfile, PlanState } from "./types";

export const COUNTERS_LOG_MS = 60_000;
/** After a plan error on second candles, minute candles only for this long, then try again. */
export const SECOND_CANDLES_RETRY_MS = 60 * 60_000;
const HOSTS: readonly CgHost[] = ["coins", "onchain"];

export interface CoinGeckoOptions {
  key: Secret | null;
  plan: "auto" | "demo" | "pro";
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
}

export function createCoinGecko(options: CoinGeckoOptions): CoinGecko & CoinGeckoExtras {
  const { clock, timers, log } = options;
  const http = { fetch: options.fetch, clock, timers, log };
  const resolver = createPlanResolver({ key: options.key, plan: options.plan }, http);
  // A plan error on second candles (a 401 on ohlcv/second) downgrades the plan as served to
  // minute candles for SECOND_CANDLES_RETRY_MS: meta's precision and badge say so, later
  // reports start on minutes, and no call is spent on seconds meanwhile (design 4.2).
  let secondsRefusedAt: number | null = null;
  const plan = (): PlanState => {
    const state = resolver.state();
    if (state.state !== "resolved" || secondsRefusedAt === null) return state;
    if (clock.now() - secondsRefusedAt >= SECOND_CANDLES_RETRY_MS) {
      secondsRefusedAt = null;
      return state;
    }
    return { ...state, profile: withoutSecondCandles(state.profile) };
  };
  const profile = (): PlanProfile | null => {
    const state = plan();
    return state.state === "resolved" ? state.profile : null;
  };

  // One budget per plan, created when the plan is known (limits depend on it).
  const budgets = new Map<PlanId, Budget>();
  const budgetOf = (p: PlanProfile): Budget => {
    let budget = budgets.get(p.id);
    if (budget === undefined) {
      budget = createBudget(p.budget, { clock, timers });
      budgets.set(p.id, budget);
    }
    return budget;
  };
  const anyBudget: Budget = {
    acquire: (bucket, priority) => {
      const p = profile();
      return p === null
        ? Promise.resolve({ ok: false, reason: "budget", retryAt: clock.now() })
        : budgetOf(p).acquire(bucket, priority);
    },
    record: (bucket, outcome, probeId) => {
      const p = profile();
      if (p !== null) budgetOf(p).record(bucket, outcome, probeId);
    },
    remaining: (bucket) => {
      const p = profile();
      return p === null
        ? { minute: 0, day: null, pausedUntil: null }
        : budgetOf(p).remaining(bucket);
    },
  };

  const tallies = new Map<CgHost, { calls: number; rateLimited: number; errors: number }>(
    HOSTS.map((h) => [h, { calls: 0, rateLimited: 0, errors: 0 }]),
  );
  const observe = (host: CgHost, result: CgCallResult) => {
    const t = tallies.get(host);
    if (t === undefined || (!result.ok && result.reason === "budget")) return;
    t.calls += 1;
    if (!result.ok && result.reason === "rate_limited") t.rateLimited += 1;
    else if (!result.ok) t.errors += 1;
  };

  const call = createCall({
    plan: () => resolver.state(),
    key: options.key,
    budget: anyBudget,
    http,
    observe,
  });
  const pools = createPoolsLoader(call, clock);
  const loadCandles = createCandleLoader(call, clock);
  const candles: typeof loadCandles = async (query, priority) => {
    const result = await loadCandles(query, priority);
    if (!result.ok && result.reason === "plan_error" && query.timeframe === "second") {
      if (secondsRefusedAt === null) log.warn("coingecko.second_candles_refused", {});
      secondsRefusedAt = clock.now();
    }
    return result;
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
  const coinProfile = createCoinProfileLoader(call, clock);
  const rawSupplyBreakdown = createSupplyBreakdownLoader(call, clock);
  const coinSupplyBreakdown: CoinGeckoExtras["coinSupplyBreakdown"] = (id, p) =>
    profile()?.id === "analyst"
      ? rawSupplyBreakdown(id, p)
      : Promise.resolve({ ok: false, reason: "plan_error", retryAt: null });
  const derivatives = createDerivativesLoader(call, clock);
  const solanaTopHolders = createTopHoldersLoader(call, clock);
  const rawTopTraders = createTopTradersLoader(call, clock);
  const rawHoldersChart = createHoldersChartLoader(call, clock);
  const solanaTopTraders: CoinGeckoExtras["solanaTopTraders"] = {
    load: (m, p) =>
      profile()?.id === "analyst"
        ? rawTopTraders.load(m, p)
        : Promise.resolve({ ok: false, reason: "plan_error", retryAt: null }),
  };
  const solanaHoldersChart: CoinGeckoExtras["solanaHoldersChart"] = {
    load: (m, d, p) =>
      profile()?.id === "analyst"
        ? rawHoldersChart.load(m, d, p)
        : Promise.resolve({ ok: false, reason: "plan_error", retryAt: null }),
  };
  const solanaTopPools = createSolanaPoolsMegafilterLoader(call, clock);
  const solanaPoolScreener = createSolanaPoolScreenerLoader(call, clock);
  const solanaTokenInfo = createSolanaTokenInfoLoader(call, clock);
  // `/coins/list?include_platform=true` is ~3.6 MiB (exceeds http.ts's 2 MiB default cap).
  const largeCall = createLargeCall({
    profile,
    key: options.key,
    budget: anyBudget,
    fetch: options.fetch,
    clock,
    timers,
  });
  const solanaPlatformIndex = createSolanaPlatformIndexLoader(largeCall, clock);
  const solanaEcosystem = createSolanaEcosystemLoader(call, clock);
  const prices = createPriceService({ call, clock, log, profile });

  const counters = (): CgCounters[] => {
    const p = profile();
    return HOSTS.map((host) => {
      const t = tallies.get(host) ?? { calls: 0, rateLimited: 0, errors: 0 };
      const left = p === null ? null : anyBudget.remaining(bucketOf(p, host));
      return {
        host,
        calls: t.calls,
        rateLimited: t.rateLimited,
        errors: t.errors,
        minuteRemaining: left?.minute ?? 0,
        dayRemaining: left?.day ?? null,
      };
    });
  };

  let ticker: TimerHandle | null = null;
  return {
    plan,
    shopPrices: (mints) => prices.prices(mints),
    tokenPools: (mint, priority) => pools(mint, priority),
    candles: (query, priority) => candles(query, priority),
    poolTrades: (query, priority) => trades(query, priority),
    walletTrades: (query, priority) =>
      profile()?.id === "analyst"
        ? walletTrades(query, priority)
        : Promise.resolve({ ok: false, reason: "plan_error", retryAt: null }),
    coinMarkets: (ids, priority) => markets(ids, priority),
    categoryMarkets: (query, priority) => categoryMarkets(query, priority),
    marketChart: (id, days, priority) => marketChart(id, days, priority),
    globalMarket: (priority) => globalMarket(priority),
    defiMarket: (priority) => defiMarket(priority),
    trending: (priority) => trending(priority),
    topMovers: (priority) => topMovers(priority),
    categories: (priority) => categories(priority),
    news: (priority) => news(priority),
    coinNews: (id, priority) => coinNews(id, priority),
    marketNewsFeed: (priority) => marketNewsFeed(priority),
    newCoinsList: (priority) => newCoinsList(priority),
    guides: (priority) => guides(priority),
    trendingSolanaPools: (priority) => trendingSolanaPools(priority),
    coinProfile: (id, priority) => coinProfile(id, priority),
    coinSupplyBreakdown,
    solanaPlatformIndex: (priority) => solanaPlatformIndex(priority),
    solanaEcosystem: (priority) => solanaEcosystem(priority),
    derivatives,
    solanaTopHolders,
    solanaTopTraders,
    solanaHoldersChart,
    solanaTopPools,
    solanaPoolScreener,
    solanaTokenInfo,
    async priceFill(input) {
      const p = profile();
      // Report routes answer 503 until the plan resolves; this guards a race only.
      if (p === null) return { reference: null, unpricedReason: "plan_error", retryAt: null };
      return priceFill(input, { profile: p, clock, pools, candles, trades });
    },
    attribution: (sources) => attributionFor(profile()?.id ?? "keyless", sources),
    counters,
    async start() {
      await resolver.start();
      ticker = timers.setInterval(() => {
        for (const c of counters()) {
          log.info("coingecko.counters", {
            host: c.host,
            calls: c.calls,
            rateLimited: c.rateLimited,
            errors: c.errors,
            minuteRemaining: c.minuteRemaining,
            dayRemaining: c.dayRemaining,
          });
        }
      }, COUNTERS_LOG_MS);
    },
    async stop() {
      resolver.stop();
      if (ticker !== null) timers.clearInterval(ticker);
      ticker = null;
    },
  };
}
