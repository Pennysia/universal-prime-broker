import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { resolveLegacyNewsRedirect } from "../../components/markets/markets-url";

export const metadata: Metadata = {
  title: "Crypto news & AI insights · Pennysia",
  description:
    "Live crypto newsroom, CoinGecko AI market insights, and featured CoinGecko Learn articles consolidated under Markets.",
};

interface NewsPageProps {
  readonly searchParams?: Promise<{ readonly tab?: string | string[] }>;
}

export default async function NewsPage({ searchParams }: NewsPageProps) {
  const params = searchParams ? await searchParams : undefined;
  redirect(resolveLegacyNewsRedirect(params?.tab));
}
