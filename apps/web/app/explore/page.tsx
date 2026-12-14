import type { Metadata } from "next";
import { ExplorePageView } from "../../components/pages/ExplorePageView";
import { parseExploreWorkspace } from "../../components/pages/explore-page-logic";

export const metadata: Metadata = {
  title: "Explore & Screen · Pennysia",
  description:
    "Browse reviewed Solana tokens, screen live DEX pools via CoinGecko Onchain Megafilter, explore 200+ ecosystem tokens, and audit screening decisions.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ExplorePage({ searchParams }: { searchParams?: SearchParams }) {
  const params = searchParams ? await searchParams : {};
  const rawView = Array.isArray(params["view"]) ? params["view"][0] : params["view"];
  const initialWorkspace = parseExploreWorkspace(rawView);

  return (
    <main id="main" tabIndex={-1}>
      <ExplorePageView initialWorkspace={initialWorkspace} />
    </main>
  );
}
