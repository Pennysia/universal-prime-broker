import type { Metadata } from "next";
import { NewsScreen } from "../../components/markets/NewsScreen";

export const metadata: Metadata = {
  title: "Crypto news · Pennysia",
  description:
    "Live crypto newsroom curated by CoinGecko News API with cover photography, publisher filters, and direct links to original reporting.",
};

export default function NewsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <NewsScreen />
    </main>
  );
}
