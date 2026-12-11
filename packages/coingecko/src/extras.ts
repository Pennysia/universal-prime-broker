/**
 * What the CoinGecko client offers beyond the lead-owned `CoinGecko` interface (types.ts),
 * until a contract change moves it there: pool trades for the prior-trade fallback, and the
 * wallet's trades for Analyst discovery. The server
 * takes these members as optional, so a stand-in without them simply skips the method.
 */
import type { MarketChartLoader } from "./endpoints/market-chart";
import type { MarketsLoader } from "./endpoints/markets";
import type { TradesLoader } from "./endpoints/trades";
import type { WalletTradesLoader } from "./endpoints/wallet-trades";

export interface CoinGeckoExtras {
  poolTrades: TradesLoader;
  /** Analyst only (else plan_error, no call): the wallet's indexed trades, for discovery. */
  walletTrades: WalletTradesLoader;
  coinMarkets?: MarketsLoader;
  marketChart?: MarketChartLoader;
}
