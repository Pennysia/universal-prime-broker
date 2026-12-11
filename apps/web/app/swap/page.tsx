import { TradeScreen } from "../../components/trade/TradeScreen";
import { WalletProvider } from "../../lib/wallet/WalletProvider";

/** Dedicated direct swap desk: quotes from every provider at once, ranked by net output. */
export default function SwapPage() {
  return (
    <main id="main" tabIndex={-1}>
      <h1>Trade</h1>
      <WalletProvider>
        <TradeScreen />
      </WalletProvider>
    </main>
  );
}
