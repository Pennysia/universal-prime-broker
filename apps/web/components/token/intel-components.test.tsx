import { describe, expect, it } from "vitest";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { markup } from "../../lib/ui/testing";
import { PreTradeAlertsStrip } from "./PreTradeAlertsStrip";
import { TokenGtScoreCard } from "./TokenGtScoreCard";

const RISKY_INTEL: TokenIntelPayload = {
  mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  info: {
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    name: "Jupiter",
    symbol: "JUP",
    decimals: 6,
    coingeckoCoinId: "jupiter-exchange-solana",
    gtScore: 48,
    gtScoreDetails: { pool: 55, transaction: 60, creation: 40, info: 50, holders: 35 },
    mintAuthority: "yes",
    freezeAuthority: "no",
    isHoneypot: "no",
    holdersCount: 12_345,
    holderDistribution: { top10Pct: 64.2, next10Pct: 12, next20Pct: 8, restPct: 15.8 },
    imageUrl: null,
    websites: [],
    twitterHandle: null,
    telegramHandle: null,
    discordUrl: null,
    description: null,
    observedAt: 1_797_000_000_000,
  },
  top10Pct: 64.2,
  top20Pct: 76.2,
  topPoolReserveUsd: 80_000,
  poolCount: 4,
  alerts: [
    {
      code: "whale_concentration_high",
      severity: "danger",
      title: "High whale concentration (64.2%)",
      detail: "Top 10 wallets hold over 60% of tracked supply.",
    },
    {
      code: "mint_authority_active",
      severity: "warn",
      title: "Mint authority active",
      detail: "Supply is not fixed.",
    },
  ],
  riskLevel: "high",
  observedAt: 1_797_000_000_000,
  reason: null,
};

describe("PreTradeAlertsStrip and TokenGtScoreCard", () => {
  it("renders PreTradeAlertsStrip with GT badge, combined live + pre-trade alert count, and zero inline styles", () => {
    const html = markup(
      <PreTradeAlertsStrip
        mint={RISKY_INTEL.mint}
        symbol="JUP"
        orderUsd={6_000}
        slippageBps={50}
        change24hPct={18.5}
        isPerp={false}
        leverage={1}
        vsMarketCentiBps={null}
        initialIntel={RISKY_INTEL}
      />,
    );
    expect(html).toContain("4 trade alerts");
    expect(html).toContain("GT 48");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders TokenGtScoreCard with 5 SVG pillar bars, authority statuses, alerts, and CoinGecko credit", () => {
    const html = markup(
      <TokenGtScoreCard mint={RISKY_INTEL.mint} symbol="JUP" initialIntel={RISKY_INTEL} />,
    );
    for (const expected of [
      "On-chain safety &amp; GT Score",
      "Risk: high",
      ">48<",
      "Pool health",
      "Transactions",
      "Creation age",
      "Token info",
      "Holders",
      "Active ⚠",
      "Revoked ✓",
      "64.2%",
      "12,345",
      "High whale concentration (64.2%)",
      "On-chain token intelligence provided by CoinGecko.",
    ]) {
      expect(html).toContain(expected);
    }
    expect(html).toContain('preserveAspectRatio="none"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});
