import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { FinancialsPanel } from "./FinancialsPanel";
import type { TokenFundamentalsWire } from "./fundamentals-client";
import { SecurityBountyCard } from "./SecurityBountyCard";
import { TokenomicsPanel } from "./TokenomicsPanel";

const SAMPLE_FUNDAMENTALS: TokenFundamentalsWire = {
  mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
  symbol: "RAY",
  name: "Raydium",
  coingeckoId: "raydium",
  observedAt: 1_797_300_000_000,
  tokenomics: {
    circulatingSupply: 270_000_000,
    totalSupply: 555_000_000,
    maxSupply: 555_000_000,
    outstandingSupply: 300_000_000,
    nonCirculatingSupply: 285_000_000,
    lastUpdated: "2026-12-15T16:57:50.000Z",
    segments: [
      { id: "circulating", label: "Circulating supply", amount: 270_000_000, pct: 48.65 },
      { id: "locked", label: "Locked / Non-circulating", amount: 285_000_000, pct: 51.35 },
    ],
    wallets: [
      {
        address: "RayTreasury11111111111111111111111111111111",
        label: "Raydium Treasury",
        blockchain: "Solana",
        balance: 285_000_000,
        pctOfTotal: 51.35,
      },
    ],
    source: "coingecko",
  },
  security: {
    immunefi: {
      project: "Raydium",
      slug: "raydium",
      url: "https://immunefi.com/bug-bounty/raydium/",
      maxBountyUsd: 505_000,
      rewards: [
        {
          severity: "critical",
          assetType: "smart_contract",
          maxRewardUsd: 505_000,
          fixedRewardUsd: null,
        },
        {
          severity: "high",
          assetType: "smart_contract",
          maxRewardUsd: null,
          fixedRewardUsd: 40_000,
        },
      ],
      ecosystem: ["Solana"],
      isPaused: false,
      kyc: true,
      assetsCount: 4,
      updatedDate: "2026-12-15T08:00:00.000Z",
    },
    rugcheck: {
      score: 120,
      scoreNormalised: 12,
      lpLockedPct: 98.5,
      risks: [
        { name: "Low concentration", description: "Well distributed", level: "info", score: 10 },
      ],
    },
  },
  financials: {
    protocolName: "Raydium",
    slug: "raydium",
    category: "Dexs",
    fees24hUsd: 410_000,
    feesChange1dPct: 18.5,
    fees7dUsd: 2_800_000,
    fees30dUsd: 11_500_000,
    revenue24hUsd: 145_000,
    revenueChange1dPct: 14.2,
    revenue7dUsd: 980_000,
    revenue30dUsd: 4_100_000,
    series: [
      { ts: 1_796_947_200_000, feesUsd: 320_000, revenueUsd: 110_000 },
      { ts: 1_797_033_600_000, feesUsd: 360_000, revenueUsd: 125_000 },
      { ts: 1_797_120_000_000, feesUsd: 410_000, revenueUsd: 145_000 },
    ],
    source: "defillama",
  },
};

describe("Token fundamentals panels (Tokenomics, Security, Financials)", () => {
  it("renders TokenomicsPanel SVG supply donut, 4-stat strip, non-circulating wallets, and zero inline styles", () => {
    const html = markup(
      <TokenomicsPanel
        tokenKey={SAMPLE_FUNDAMENTALS.mint ?? "RAY"}
        symbol="RAY"
        name="Raydium"
        initialFundamentals={SAMPLE_FUNDAMENTALS}
      />,
    );
    expect(html).toContain("RAY supply distribution");
    expect(html).toContain("48.65%");
    expect(html).toContain("51.35%");
    expect(html).toContain("Non-circulating wallets");
    expect(html).toContain("Raydium Treasury");
    expect(html).toContain("CoinGecko API");
    expect(html).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <TokenomicsPanel tokenKey="X" symbol="X" name="Unknown" initialFundamentals={null} />,
    );
    expect(emptyHtml).toContain("No supply breakdown is currently published");
    expect(emptyHtml).not.toMatch(/ style\s*=/);
  });

  it("renders SecurityBountyCard with Immunefi bug bounty, severity payouts, RugCheck scan, and zero inline styles", () => {
    const html = markup(
      <SecurityBountyCard
        tokenKey={SAMPLE_FUNDAMENTALS.mint ?? "RAY"}
        symbol="RAY"
        name="Raydium"
        initialFundamentals={SAMPLE_FUNDAMENTALS}
      />,
    );
    expect(html).toContain("Immunefi");
    expect(html).toContain("Maximum Bug Bounty");
    expect(html).toContain("$505,000");
    expect(html).toContain("https://immunefi.com/bug-bounty/raydium/");
    expect(html).toContain("Bug Bounty Details");
    expect(html).toContain("RugCheck SPL scan");
    expect(html).toContain("Risk score 12/100");
    expect(html).toContain("LP locked 98.5%");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders FinancialsPanel with 24h Fees, 24h Revenue, range selector, pure SVG chart, and zero inline styles", () => {
    const html = markup(
      <FinancialsPanel
        tokenKey={SAMPLE_FUNDAMENTALS.mint ?? "RAY"}
        symbol="RAY"
        name="Raydium"
        initialFundamentals={SAMPLE_FUNDAMENTALS}
      />,
    );
    expect(html).toContain("24h Fees");
    expect(html).toContain("24h Revenue");
    expect(html).toContain("$410,000.00");
    expect(html).toContain("$145,000.00");
    expect(html).toContain("RAY Fees &amp; Revenue");
    for (const r of ["1M", "3M", "6M", "1Y", "Max"]) expect(html).toContain(`>${r}</button>`);
    expect(html).toContain("<polyline");
    expect(html).toContain("Data via DefiLlama");
    expect(html).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <FinancialsPanel tokenKey="MEME" symbol="MEME" name="Meme Coin" initialFundamentals={null} />,
    );
    expect(emptyHtml).toContain("Protocol fees and revenue metrics are not published");
    expect(emptyHtml).not.toMatch(/ style\s*=/);
  });
});
