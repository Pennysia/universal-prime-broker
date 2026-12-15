import type { Metadata } from "next";
import { NewTokensSniperScreen } from "../../components/launchpad/NewTokensSniperScreen";

export const metadata: Metadata = {
  title: "New tokens · Pennysia",
  description:
    "Live Solana launchpad sniper feed with fail-closed safety gates, $100 executable quote checks, 5-pillar GT Score, and early top traders.",
};

export default function NewTokensPage() {
  return (
    <main id="main" tabIndex={-1}>
      <NewTokensSniperScreen />
    </main>
  );
}
