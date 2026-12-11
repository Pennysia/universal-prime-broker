import type { Metadata } from "next";
import { PerpsScreen } from "../../components/markets/PerpsScreen";

export const metadata: Metadata = {
  title: "Solana Perps · Pennysia",
  description:
    "Compare live Solana perpetual futures mark prices, funding rates, open interest, and order previews across Pacifica, Phoenix Perps, and Jupiter Perps.",
};

export default function PerpsPage() {
  return (
    <main id="main" tabIndex={-1}>
      <PerpsScreen />
    </main>
  );
}
