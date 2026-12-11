import type { Metadata } from "next";
import { ProvidersDirectory } from "../../components/providers/ProvidersDirectory";

export const metadata: Metadata = {
  title: "Providers · Pennysia",
  description:
    "Every Solana aggregator, AMM, and RFQ market maker Pennysia compares on each swap, with live status and on-chain safety guarantees.",
};

export default function ProvidersPage() {
  return (
    <main id="main" tabIndex={-1}>
      <ProvidersDirectory />
    </main>
  );
}
