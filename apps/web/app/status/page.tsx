import type { Metadata } from "next";
import { StatusView } from "../../components/info/StatusView";

export const metadata: Metadata = {
  title: "Data status · Pennysia",
  description:
    "Live status of Pennysia's CoinGecko plan, Solana RPC capabilities, and all 11 liquidity providers.",
};

export default function StatusPage() {
  return (
    <main id="main" tabIndex={-1}>
      <StatusView />
    </main>
  );
}
