import type { Metadata } from "next";
import { MarketsHub } from "../../components/markets/MarketsHub";

export const metadata: Metadata = {
  title: "Markets & intelligence · Pennysia",
  description:
    "Global crypto macro, SOL community sentiment, 24h top movers, trending Solana DEX pools, live crypto news, and 200+ Solana ecosystem tokens powered by CoinGecko API.",
};

export default function MarketsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <MarketsHub />
    </main>
  );
}
