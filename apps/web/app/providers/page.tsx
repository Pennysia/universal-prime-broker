import type { Metadata } from "next";
import { DeliveryRecordCard } from "../../components/account/DeliveryRecordCard";
import { ProvidersDirectory } from "../../components/providers/ProvidersDirectory";

export const metadata: Metadata = {
  title: "Providers & Status · Pennysia",
  description:
    "Every Solana aggregator, AMM, RFQ market maker, and perps venue Pennysia routes across, with live feed health, RPC rent, and on-chain safety guarantees.",
};

export default function ProvidersPage() {
  return (
    <main id="main" tabIndex={-1}>
      <ProvidersDirectory />
      <DeliveryRecordCard />
    </main>
  );
}
