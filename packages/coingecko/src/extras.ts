/**
 * What the CoinGecko client offers beyond the lead-owned `CoinGecko` interface (types.ts),
 * until a contract change moves it there: pool trades for the prior-trade fallback, wallet
 * trades for Analyst discovery, market stats, historical market charts, intelligence feeds,
 * coin fundamentals/sentiment, and Solana ecosystem universe indexers.
 */
import type {
  CoinNewsLoader,
  MarketNewsFeedLoader,
  NewCoinsListLoader,
} from "./endpoints/calendar-feed";
import type { CoinProfileLoader } from "./endpoints/coin-profile";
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
import type { MarketChartLoader } from "./endpoints/market-chart";
import type { CategoryMarketsLoader } from "./endpoints/market-health";
import type { MarketsLoader } from "./endpoints/markets";
import type { SolanaPoolsMegafilterLoader } from "./endpoints/pools-megafilter";
import type { SolanaPoolScreenerLoader } from "./endpoints/pools-screener";
import type { SolanaEcosystemLoader, SolanaPlatformIndexLoader } from "./endpoints/solana-universe";
import type { SupplyBreakdownLoader } from "./endpoints/supply-breakdown";
import type { SolanaTokenInfoLoader } from "./endpoints/token-info";
import type { TopHoldersLoader } from "./endpoints/top-holders";
import type { TopTradersLoader } from "./endpoints/top-traders";
import type { TradesLoader } from "./endpoints/trades";
import type { WalletTradesLoader } from "./endpoints/wallet-trades";

export interface CoinGeckoExtras {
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
  coinProfile?: CoinProfileLoader;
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
}
