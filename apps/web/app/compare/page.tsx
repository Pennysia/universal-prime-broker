import type { Metadata } from "next";
import { CompareView } from "../../components/pages/CompareView";
import { parseCompareSymbols } from "../../components/pages/query-params";

export const metadata: Metadata = {
  title: "Compare tokens · Pennysia",
  description:
    "Put up to four reviewed Solana tokens side by side: rebased 7-day performance, live prices, volumes, market caps, and one-click swaps.",
};

type Props = {
  searchParams?: Promise<{ tokens?: string | string[]; t?: string | string[] }>;
};

export default async function ComparePage({ searchParams }: Props) {
  const params = searchParams ? await searchParams : {};
  const initialSymbols = parseCompareSymbols(params.tokens ?? params.t);

  return (
    <main id="main" tabIndex={-1}>
      <CompareView initialSymbols={initialSymbols} />
    </main>
  );
}
