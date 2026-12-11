import type { Metadata } from "next";
import { PortfolioView } from "../../components/pages/PortfolioView";
import { parsePortfolioTab } from "../../components/pages/query-params";

export const metadata: Metadata = {
  title: "Portfolio · Pennysia",
  description:
    "Your connected Solana wallet balances at live prices and your local token watchlist.",
  robots: { index: false, follow: false },
};

type Props = {
  searchParams?: Promise<{ tab?: string }>;
};

export default async function PortfolioPage({ searchParams }: Props) {
  const params = searchParams ? await searchParams : {};
  const initialTab = parsePortfolioTab(params.tab);

  return (
    <main id="main" tabIndex={-1}>
      <PortfolioView initialTab={initialTab} />
    </main>
  );
}
