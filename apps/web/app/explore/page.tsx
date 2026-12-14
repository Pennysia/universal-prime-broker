import type { Metadata } from "next";
import { ExplorePageView } from "../../components/pages/ExplorePageView";
import {
  parseExploreWorkspace,
  parseScreenerSubMode,
} from "../../components/pages/explore-page-logic";

export const metadata: Metadata = {
  title: "Explore tokens · Pennysia",
  description:
    "Browse Solana tokens across Trending, Top Gainers, Top Losers, Newly Listed, and Screener in grid or list view.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ExplorePage({ searchParams }: { searchParams?: SearchParams }) {
  const params = searchParams ? await searchParams : {};
  const rawView = Array.isArray(params["view"]) ? params["view"][0] : params["view"];
  const initialWorkspace = parseExploreWorkspace(rawView);
  const initialScreenerMode = parseScreenerSubMode(rawView);

  return (
    <main id="main" tabIndex={-1}>
      <ExplorePageView
        initialWorkspace={initialWorkspace}
        initialScreenerMode={initialScreenerMode}
      />
    </main>
  );
}
