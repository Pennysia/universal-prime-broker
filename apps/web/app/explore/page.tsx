import type { Metadata } from "next";
import { ExplorePageView } from "../../components/pages/ExplorePageView";

export const metadata: Metadata = {
  title: "Explore tokens · Pennysia",
  description:
    "Browse Solana tokens across Trending, Hot, Top Gainers, Top Losers, Newly Listed, and every token category in grid or list view.",
};

export default function ExplorePage() {
  return (
    <main id="main" tabIndex={-1}>
      <ExplorePageView />
    </main>
  );
}
