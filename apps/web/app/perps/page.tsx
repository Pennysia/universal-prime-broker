import type { Metadata } from "next";
import { PerpsScreen } from "../../components/markets/PerpsScreen";

export const metadata: Metadata = {
  title: "Perps Analytics · Pennysia",
  description:
    "Compare live Solana perpetual futures mark prices, funding carry spreads, open interest, L2 depth, and non-custodial order previews across Solana-native venues.",
};

export default function PerpsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <PerpsScreen />
    </main>
  );
}
