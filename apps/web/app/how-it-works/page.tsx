import type { Metadata } from "next";
import { GuidePageView } from "../../components/info/GuidePageView";

export const metadata: Metadata = {
  title: "Guide & FAQ · Pennysia",
  description:
    "How Pennysia compares offers across Solana spot and perps venues, enforces minimum output on-chain, scores fills, and answers common questions.",
};

export default function HowItWorksPage() {
  return (
    <main id="main" tabIndex={-1}>
      <GuidePageView />
    </main>
  );
}
