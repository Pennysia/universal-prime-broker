import type { Metadata } from "next";
import { NewsInsightsPage } from "../../components/news/NewsInsightsPage";

export const metadata: Metadata = {
  title: "Crypto news & AI insights · Pennysia",
  description:
    "Live crypto newsroom and AI market insights curated by CoinGecko API with publisher filters, related Solana tokens, and direct publisher links.",
};

export default function NewsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <NewsInsightsPage />
    </main>
  );
}
