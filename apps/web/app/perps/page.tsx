import type { Metadata } from "next";
import { PerpsScreen } from "../../components/markets/PerpsScreen";

export const metadata: Metadata = {
  title: "Perps Analytics · Pennysia",
  description:
    "Compare live Solana perpetual futures mark prices, funding rates, open interest, L2 depth, and order previews across 10 Solana-native and omnichain venues.",
};

export default function PerpsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <PerpsScreen />
    </main>
  );
}
