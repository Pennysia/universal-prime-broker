import type { Metadata } from "next";
import { NewTokensScreen } from "../../components/markets/NewTokensScreen";

export const metadata: Metadata = {
  title: "New tokens · Pennysia",
  description:
    "Scan newly created Solana launchpad pools with fail-closed safety gates for mint authority, freeze authority, Token-2022 extensions, liquidity, and holder concentration.",
};

export default function NewTokensPage() {
  return (
    <main id="main" tabIndex={-1}>
      <NewTokensScreen />
    </main>
  );
}
