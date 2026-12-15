import type { Metadata } from "next";
import { RankingPageView } from "../../components/pages/RankingPageView";

export const metadata: Metadata = {
  title: "Rankings · Pennysia",
  description:
    "Top 10 Solana token rankings across Trending, Top Gainers, Top Losers, and Newly Listed, filterable by token category.",
};

export default function RankingPage() {
  return (
    <main id="main" tabIndex={-1}>
      <RankingPageView />
    </main>
  );
}
