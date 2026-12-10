import { TradeScreen } from "../components/trade/TradeScreen";
import { WalletProvider } from "../lib/wallet/WalletProvider";

/** Trade: quotes from every provider at once, ranked by what reaches the wallet. */
export default function TradePage() {
  return (
    <main>
      <h1>Trade</h1>
      <WalletProvider>
        <TradeScreen />
      </WalletProvider>
    </main>
  );
}
