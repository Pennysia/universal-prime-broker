import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { HoldingBriefDrawer } from "../pages/HoldingBriefDrawer";
import type { PortfolioHolding } from "../pages/portfolio-math";
import {
  ANALYST_TIER_REQUIRED_COPY,
  type WalletIntelWire,
} from "../wallet-profiler/wallet-intel-api";
import { PortfolioPnlStrip } from "./PortfolioPnlStrip";
import { PortfolioRiskRadar } from "./PortfolioRiskRadar";
import {
  formatOverhangPct,
  formatShortHedgeBadge,
  type PortfolioHoldingRiskWire,
  type PortfolioRiskResponseWire,
  perpShortHedgeHref,
} from "./portfolio-risk-api";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SOL_TOKEN = enrichTokens(REVIEWED_TOKENS, [
  {
    mint: "So11111111111111111111111111111111111111112",
    priceUsd: 150,
    change1hPct: 0.4,
    change24hPct: 4.5,
    change7dPct: 12,
    marketCapUsd: 70_000_000_000,
    volume24hUsd: 3_000_000_000,
    high24hUsd: 155,
    low24hUsd: 140,
    liquidityUsd: 400_000_000,
    buySharePct: 58,
    sparkline7d: [135, 140, 145, 150],
    observedAt: 1_797_000_000_000,
  },
]).find((t) => t.symbol === "SOL");

if (!SOL_TOKEN) throw new Error("expected SOL token");

const SOL_HOLDING: PortfolioHolding = {
  token: SOL_TOKEN,
  raw: 20_000_000_000n,
  balanceText: "20 SOL",
  valueUsd: 3_000,
  sharePct: 60,
};

const SAMPLE_RISK_ITEM: PortfolioHoldingRiskWire = {
  mint: SOL_TOKEN.mint,
  symbol: "SOL",
  name: "Solana",
  valueUsd: 3_000,
  nonCirculatingOverhangPct: 48.5,
  circulatingSupply: 515_000_000,
  totalSupply: 1_000_000_000,
  topNonCirculatingWallet: {
    address: "FoundationTreasury11111111111111111111111111",
    label: "Foundation Treasury",
    blockchain: "solana",
    pctOfTotal: 22.4,
  },
  supplyReason: null,
  mintAuthority: "no",
  freezeAuthority: "yes",
  isHoneypot: "no",
  gtScore: 84,
  top10HolderPct: 35.2,
  tokenInfoReason: null,
  rugCheck: {
    score: 250,
    scoreNormalised: 15,
    lpLockedPct: 92,
    dangerCount: 0,
    warnCount: 1,
    topRisk: null,
  },
  perpHedge: {
    venue: "hyperliquid",
    symbol: "SOL",
    fundingRateHourlyBps: 0.45,
    shortCostHourlyBps: -0.45,
    maxLeverage: 20,
    href: "/t/SOL?mode=perp&side=short",
  },
  flags: ["Freeze authority active", "49% supply overhang"],
  severity: "high",
};

const SAMPLE_RISK_RESPONSE: PortfolioRiskResponseWire = {
  wallet: WALLET,
  observedAt: 1_797_000_000_000,
  summary: {
    auditedCount: 2,
    totalHoldings: 2,
    highOverhangCount: 1,
    authorityRiskCount: 1,
    rugDangerCount: 0,
    hedgeableCount: 1,
  },
  holdings: [
    SAMPLE_RISK_ITEM,
    {
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      symbol: "USDC",
      name: "USD Coin",
      valueUsd: 2_000,
      nonCirculatingOverhangPct: null,
      circulatingSupply: null,
      totalSupply: null,
      topNonCirculatingWallet: null,
      supplyReason: "not_found",
      mintAuthority: null,
      freezeAuthority: null,
      isHoneypot: null,
      gtScore: null,
      top10HolderPct: null,
      tokenInfoReason: "not_found",
      rugCheck: null,
      perpHedge: null,
      flags: [],
      severity: "unknown",
    },
  ],
};

const SAMPLE_INTEL: WalletIntelWire = {
  wallet: WALLET,
  observedAt: 1_797_000_000_000,
  tierRequired: false,
  summary: {
    totalRealizedPnlUsd: 6_400,
    totalUnrealizedPnlUsd: -450.5,
    totalValueUsd: 5_000,
    winRatePct: 75,
    winningTokens: 3,
    evaluatedTokens: 4,
    totalVolumeUsd: 82_000,
    totalTrades: 19,
    totalTokens: 4,
  },
  tokenStats: [],
  balances: [],
  transfers: [],
  nextTransferCursor: null,
  errors: { pnl: null, balances: null, transfers: null },
};

describe("Portfolio PnL strip, Overhang/Risk Radar, and enriched HoldingBriefDrawer", () => {
  it("renders PortfolioPnlStrip with realized/unrealized PnL and human-readable error states", () => {
    const html = markup(<PortfolioPnlStrip wallet={WALLET} intel={SAMPLE_INTEL} />);
    expect(html).toContain("On-chain PnL");
    expect(html).toContain("75.0%");
    expect(html).toContain(`href="/wallet/${WALLET}"`);
    expect(html).not.toMatch(/ style\s*=/);

    const errHtml = markup(
      <PortfolioPnlStrip
        wallet={WALLET}
        intel={{
          ...SAMPLE_INTEL,
          errors: { pnl: "bad_response", balances: null, transfers: null },
        }}
      />,
    );
    expect(errHtml).not.toContain("bad_response");
    expect(errHtml).toContain("temporarily unavailable");

    const tierHtml = markup(
      <PortfolioPnlStrip
        wallet={WALLET}
        intel={{
          ...SAMPLE_INTEL,
          tierRequired: true,
          errors: {
            pnl: ANALYST_TIER_REQUIRED_COPY,
            balances: ANALYST_TIER_REQUIRED_COPY,
            transfers: ANALYST_TIER_REQUIRED_COPY,
          },
        }}
      />,
    );
    expect(tierHtml).toContain(ANALYST_TIER_REQUIRED_COPY);
  });

  it("renders PortfolioRiskRadar with overhang %, top locked wallet, flags, and 1-click Hedge on Perps", () => {
    const html = markup(<PortfolioRiskRadar risk={SAMPLE_RISK_RESPONSE} />);
    expect(html).toContain("Holdings safety");
    expect(html).toContain("48.5%");
    expect(html).toContain("Foundation Treasury (22.4%)");
    expect(html).toContain("Freeze authority active");
    expect(html).toContain('href="/t/SOL?mode=perp&amp;side=short"');
    expect(html).toContain("Hedge on Perps");
    expect(html).toContain("Hyperliquid · +0.45 bps/h earn");
    // Missing supply_breakdown renders dash, never 0%
    expect(html).toContain("Supply breakdown &amp; authority audit unavailable");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("enriches HoldingBriefDrawer with overhang %, top wallet, flags, and Hedge on Perps CTA", () => {
    const html = markup(
      <table>
        <tbody>
          <HoldingBriefDrawer
            holding={SOL_HOLDING}
            news={[]}
            colSpan={8}
            nowMs={1_797_000_000_000}
            risk={SAMPLE_RISK_ITEM}
          />
        </tbody>
      </table>,
    );
    expect(html).toContain("Non-circ. overhang");
    expect(html).toContain("48.5%");
    expect(html).toContain("Revoked / Active");
    expect(html).toContain("Foundation Treasury (22.4%)");
    expect(html).toContain('href="/t/SOL?mode=perp&amp;side=short"');
    expect(html).toContain("Hedge on Perps");
    expect(html).toContain("Hyperliquid · +0.45 bps/h earn");
    expect(html).not.toMatch(/ style\s*=/);

    expect(formatOverhangPct(null)).toBe("—");
    expect(perpShortHedgeHref("JUP")).toBe("/t/JUP?mode=perp&side=short");
    expect(
      formatShortHedgeBadge({
        venue: "jupiter_perps",
        symbol: "SOL-PERP",
        fundingRateHourlyBps: 0.3,
        shortCostHourlyBps: 0.3,
        maxLeverage: 50,
        href: "/t/SOL?mode=perp&side=short",
      }),
    ).toBe("Jupiter Perps · 0.30 bps/h cost");
  });
});
