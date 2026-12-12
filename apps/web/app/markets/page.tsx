import type { Metadata } from "next";
import { MarketsHub } from "../../components/markets/MarketsHub";

export const metadata: Metadata = {
  title: "Markets & intelligence · Pennysia",
  description:
    "4-level Market Health Terminal (market, industry, submarket, token treemap), sector breadth, SOL sentiment, trending Solana DEX pools, live crypto news, and 200+ Solana tokens powered by CoinGecko API.",
};

export default function MarketsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <MarketsHub />
    </main>
  );
}
