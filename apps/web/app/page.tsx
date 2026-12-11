import Link from "next/link";
import { HomeHeroFacts, TokenShowcase } from "../components/trade/TokenShowcase";
import showcaseStyles from "../components/trade/TokenShowcase.module.css";
import { TradeScreen } from "../components/trade/TradeScreen";
import { WalletProvider } from "../lib/wallet/WalletProvider";

/** Trade: quotes from every provider at once, ranked by what reaches the wallet. */
export default function TradePage() {
  return (
    <main id="main" tabIndex={-1}>
      <h1>Trade</h1>
      <HomeHeroFacts />
      <section className={showcaseStyles["deskShell"]} aria-label="Best-price swap desk">
        <div className={showcaseStyles["promoStrip"]}>
          <span className={showcaseStyles["promoLead"]}>Best-price Solana spot desk</span>
          <span className={showcaseStyles["promoSep"]} aria-hidden="true" />
          <span className={showcaseStyles["promoNote"]}>
            Compare up to 11 providers net of fees, guarded on-chain
          </span>
          <Link href="/providers" className={showcaseStyles["promoCta"]}>
            All providers ›
          </Link>
        </div>
        <div className={showcaseStyles["deskInner"]}>
          <WalletProvider>
            <TradeScreen />
          </WalletProvider>
        </div>
      </section>
      <TokenShowcase />
    </main>
  );
}
