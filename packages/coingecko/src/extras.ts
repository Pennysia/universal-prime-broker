/**
 * What the CoinGecko client offers beyond the lead-owned `CoinGecko` interface (types.ts),
 * until a contract change moves it there: pool trades for the prior-trade fallback, wallet
 * trades for Analyst discovery, market stats, historical market charts, intelligence feeds,
 * coin fundamentals/sentiment, Solana ecosystem indexers, Analyst+ deep intel, and Pro WS.
 */
import type {
  CoinNewsLoader,
  MarketNewsFeedLoader,
  NewCoinsListLoader,
} from "./endpoints/calendar-feed";
import type { CoinHistoryLoader } from "./endpoints/coin-history";
import type { CoinProfileLoader } from "./endpoints/coin-profile";
import type { CoinsMegafilterLoader } from "./endpoints/coins-megafilter";
import type { DerivativesLoader } from "./endpoints/derivatives";
import type { HoldersChartLoader } from "./endpoints/holders-chart";
import type {
  DefiLoader,
  GlobalLoader,
  TopMoversLoader,
  TrendingLoader,
} from "./endpoints/intelligence";
import type {
  CategoriesLoader,
  GuidesLoader,
  NewsLoader,
  TrendingPoolsLoader,
} from "./endpoints/intelligence-feed";
import type { PoolLiquidityEventsLoader } from "./endpoints/liquidity-events";
import type {
  FearGreedChartLoader,
  GlobalMarketCapChartLoader,
  MarketInsightsLoader,
} from "./endpoints/macro-insights";
import type { MarketChartLoader } from "./endpoints/market-chart";
import type { CategoryMarketsLoader } from "./endpoints/market-health";
import type { MarketsLoader } from "./endpoints/markets";
import type { NewPoolsLoader } from "./endpoints/new-pools";
import type {
  OnchainCategoriesLoader,
  OnchainCategoryPoolsLoader,
} from "./endpoints/onchain-categories";
import type { DerivativesUnderlyingsLoader } from "./endpoints/perps-underlyings";
import type { SolanaNetworkPoolsLoader, SolanaSearchPoolsLoader } from "./endpoints/pool-search";
import type { SolanaPoolsMegafilterLoader } from "./endpoints/pools-megafilter";
import type { SolanaPoolScreenerLoader } from "./endpoints/pools-screener";
import type { RwaMarketsLoader } from "./endpoints/rwas";
import type { SolanaEcosystemLoader, SolanaPlatformIndexLoader } from "./endpoints/solana-universe";
import type { SupplyBreakdownLoader } from "./endpoints/supply-breakdown";
import type { CoinTickersLoader } from "./endpoints/tickers";
import type { SolanaTokenInfoLoader } from "./endpoints/token-info";
import type { SolanaTokenListLoader } from "./endpoints/token-list";
import type { TokenOhlcvLoader, TokenTradesLoader } from "./endpoints/token-market";
import type { TopHoldersLoader } from "./endpoints/top-holders";
import type { TopTradersLoader } from "./endpoints/top-traders";
import type { TradesLoader } from "./endpoints/trades";
import type { PublicTreasuriesLoader } from "./endpoints/treasuries";
import type {
  WalletBalancesLoader,
  WalletPnlLoader,
  WalletTransfersLoader,
} from "./endpoints/wallet-intel";
import type { WalletTradesLoader } from "./endpoints/wallet-trades";
import type { CgKeyInfo } from "./types";
import type { CgWebSocketClient } from "./ws";

export interface CoinGeckoExtras {
  keyInfo?: () => CgKeyInfo | null;
  poolTrades: TradesLoader;
  /** Analyst only (else plan_error, no call): the wallet's indexed trades, for discovery. */
  walletTrades: WalletTradesLoader;
  coinMarkets?: MarketsLoader;
  categoryMarkets?: CategoryMarketsLoader;
  marketChart?: MarketChartLoader;
  globalMarket?: GlobalLoader;
  defiMarket?: DefiLoader;
  trending?: TrendingLoader;
  topMovers?: TopMoversLoader;
  categories?: CategoriesLoader;
  news?: NewsLoader;
  coinNews?: CoinNewsLoader;
  marketNewsFeed?: MarketNewsFeedLoader;
  newCoinsList?: NewCoinsListLoader;
  guides?: GuidesLoader;
  trendingSolanaPools?: TrendingPoolsLoader;
  solanaNewPools?: NewPoolsLoader;
  coinProfile?: CoinProfileLoader;
  coinTickers?: CoinTickersLoader;
  coinSupplyBreakdown?: SupplyBreakdownLoader;
  solanaPlatformIndex?: SolanaPlatformIndexLoader;
  solanaEcosystem?: SolanaEcosystemLoader;
  derivatives?: DerivativesLoader;
  solanaTopHolders?: TopHoldersLoader;
  solanaTopTraders?: TopTradersLoader;
  solanaHoldersChart?: HoldersChartLoader;
  solanaTopPools?: SolanaPoolsMegafilterLoader;
  solanaPoolScreener?: SolanaPoolScreenerLoader;
  solanaTokenInfo?: SolanaTokenInfoLoader;
  solanaPoolLiquidityEvents?: PoolLiquidityEventsLoader;
  solanaTokenOhlcv?: TokenOhlcvLoader;
  solanaTokenTrades?: TokenTradesLoader;
  solanaWalletPnl?: WalletPnlLoader;
  solanaWalletBalances?: WalletBalancesLoader;
  solanaWalletTransfers?: WalletTransfersLoader;
  marketInsights?: MarketInsightsLoader;
  globalFearGreedChart?: FearGreedChartLoader;
  globalMarketCapChart?: GlobalMarketCapChartLoader;
  solanaTokenList?: SolanaTokenListLoader;
  solanaSearchPools?: SolanaSearchPoolsLoader;
  /** Demo+ `/onchain/networks/solana/pools?page=...` fallback (distinct from Analyst megafilter). */
  solanaNetworkPools?: SolanaNetworkPoolsLoader;
  coinsMegafilter?: CoinsMegafilterLoader;
  onchainCategories?: OnchainCategoriesLoader;
  onchainCategoryPools?: OnchainCategoryPoolsLoader;
  publicTreasuries?: PublicTreasuriesLoader;
  rwaMarkets?: RwaMarketsLoader;
  derivativesUnderlyings?: DerivativesUnderlyingsLoader;
  coinHistory?: CoinHistoryLoader;
  ws?: CgWebSocketClient;
}
