import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { markup } from "../../lib/ui/testing";
import { PreTradeAlertsStrip } from "./PreTradeAlertsStrip";
import type { TokenProfileData } from "./profile-types";
import { TokenGtScoreCard } from "./TokenGtScoreCard";
import { TokenAboutPanel } from "./TokenInfoPanels";
import { TokenSentimentCard } from "./TokenSentimentCard";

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

  it("renders rich CoinGecko profile metadata, multi-horizon performance, categories, and project links", () => {
    const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL") as TokenInfo;
    const richProfile: TokenProfileData = {
      tier: "reviewed",
      mint: sol.mint,
      symbol: sol.symbol,
      name: sol.name,
      decimals: sol.decimals,
      program: sol.program,
      logoUrl: sol.logoUrl,
      coingeckoId: "solana",
      sentimentUpPct: 78.4,
      sentimentDownPct: 21.6,
      marketCapRank: 6,
      athUsd: 293.31,
      athChangePct: -36.5,
      athDate: "2025-01-19T11:15:00.000Z",
      atlUsd: 0.5008,
      atlChangePct: 37100,
      atlDate: "2020-05-11T19:35:00.000Z",
      circulatingSupply: 490_000_000,
      totalSupply: 594_000_000,
      maxSupply: null,
      priceUsd: 186.2,
      change24hPct: 3.2,
      change7dPct: 12.4,
      change30dPct: -5.1,
      change1yPct: 84.5,
      marketCapUsd: 91_200_000_000,
      fdvUsd: 110_600_000_000,
      volume24hUsd: 4_100_000_000,
      description:
        "Solana is a high-throughput Layer 1 blockchain built for low-latency DeFi, payments, and consumer applications.",
      categories: ["Smart Contract Platform", "Layer 1 (L1)", "Solana Ecosystem"],
      genesisDate: "2020-03-16",
      watchlistUsers: 1_850_000,
      community: {
        twitterFollowers: 3_100_000,
        telegramUsers: 85_000,
        redditSubscribers: 260_000,
      },
      links: {
        website: "https://solana.com",
        whitepaper: "https://solana.com/solana-whitepaper.pdf",
        x: "https://x.com/solana",
        telegram: "https://t.me/solana",
        discord: "https://discord.com/invite/solana",
        github: "https://github.com/solana-labs/solana",
        reddit: "https://www.reddit.com/r/solana",
        coingecko: "https://www.coingecko.com/en/coins/solana",
      },
      observedAt: 1_797_000_000_000 as UnixMs,
      source: "coingecko",
    };

    const cardHtml = markup(<TokenSentimentCard token={sol} initialProfile={richProfile} />);
    for (const expected of [
      "May 11, 2020",
      "Mar 16, 2020",
      "1.9M",
      "3.1M X",
      "85.0K Telegram",
      "260K Reddit",
      "+12.4%",
      "-5.10%",
      "+84.5%",
      "Smart Contract Platform",
      "Whitepaper",
      "GitHub",
      "Discord",
      "Telegram",
      "Reddit",
    ]) {
      expect(cardHtml).toContain(expected);
    }
    expect(cardHtml).not.toMatch(/ style\s*=/);

    const aboutHtml = markup(<TokenAboutPanel token={sol} profile={richProfile} />);
    expect(aboutHtml).toContain("Global rank #6 on CoinGecko");
    expect(aboutHtml).toContain("Solana is a high-throughput Layer 1 blockchain");
    expect(aboutHtml).toContain("Project links");
    expect(aboutHtml).toContain("Whitepaper");
    expect(aboutHtml).toContain("Mar 16, 2020");
    expect(aboutHtml).not.toMatch(/ style\s*=/);
  });
});
