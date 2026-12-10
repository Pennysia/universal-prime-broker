/**
 * What the CoinGecko client offers beyond the lead-owned `CoinGecko` interface (types.ts),
 * until a contract change moves it there: pool trades for the prior-trade fallback. The server
 * takes these members as optional, so a stand-in without them simply skips the method.
 */
import type { TradesLoader } from "./endpoints/trades";

export interface CoinGeckoExtras {
  poolTrades: TradesLoader;
}
