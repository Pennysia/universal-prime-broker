import type { Metadata } from "next";
import { PortfolioView } from "../../components/pages/PortfolioView";
import { parsePortfolioTab } from "../../components/pages/query-params";

export const metadata: Metadata = {
  title: "Profile · Pennysia",
  description:
    "Your Pennysia profile credentials, Solana wallet controls, unified portfolio, and watchlist.",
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
