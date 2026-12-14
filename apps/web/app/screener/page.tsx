import type { Metadata } from "next";
import { ScreenerTerminal } from "../../components/screener/ScreenerTerminal";

export const metadata: Metadata = {
  title: "Solana Trading Screener · Pennysia",
  description:
    "Filter live Solana DEX pools and 200+ ecosystem tokens by CoinGecko GT Score, liquidity, volume, FDV, pool age, and order flow.",
};

export default function ScreenerPage() {
  return (
    <main id="main" tabIndex={-1}>
      <ScreenerTerminal />
    </main>
  );
}
