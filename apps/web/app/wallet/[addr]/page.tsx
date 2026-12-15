import { isAddress } from "@upb/core/model/amount";
import type { Metadata } from "next";
import { WalletProfilerView } from "../../../components/wallet-profiler/WalletProfilerView";
import { shortAddress } from "../../../lib/ui/links";

type Props = {
  params: Promise<{ addr: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { addr } = await params;
  const decoded = decodeURIComponent(addr).trim();
  const label = isAddress(decoded) ? shortAddress(decoded) : "Wallet";
  return {
    title: `${label} · Smart-Money Profiler · Pennysia`,
    description:
      "Solana wallet realized/unrealized PnL, SPL bag composition, and transfer forensics.",
    robots: { index: false, follow: false },
  };
}

export default async function WalletProfilerPage({ params }: Props) {
  const { addr } = await params;
  let decoded = addr;
  try {
    decoded = decodeURIComponent(addr);
  } catch {
    decoded = addr;
  }

  return (
    <main id="main" tabIndex={-1}>
      <WalletProfilerView address={decoded} />
    </main>
  );
}
