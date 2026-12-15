import { describe, expect, it } from "vitest";
import type { TokenIntelPayload, TopTraderWire } from "../../lib/market/token-intel";
import { markup } from "../../lib/ui/testing";
import {
  buildHolderBandSegments,
  buildHolderTrendGeometry,
  computeCostBasisDeltaPct,
  computeSmartMoneyAvgEntryUsd,
  resolveSmartMoneyAvgEntryUsd,
} from "./TokenSmartMoneyMath";
import { TokenSmartMoneyPanel } from "./TokenSmartMoneyPanel";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const WALLET_BASE = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWW";
const INLINE_ATTR = ["sty", "le="].join("");
const NOW = 1_797_100_000_000;

function makeTraders(count: number): TopTraderWire[] {
  return Array.from({ length: count }, (_, idx) => ({
    address: `${WALLET_BASE}${idx}`,
    label: idx === 0 ? "Smart Fund A" : null,
    realizedPnlUsd: idx % 2 === 0 ? 18_500 * (idx + 1) : -3_200,
    unrealizedPnlUsd: idx % 2 === 0 ? 4_400 : -1_900,
    avgBuyPriceUsd: 140 + idx * 4,
    avgSellPriceUsd: 168 + idx * 2,
    totalBuyUsd: 80_000 + idx * 10_000,
    totalSellUsd: 95_000 + idx * 8_000,
    totalBuyCount: 5 + idx,
    totalSellCount: 3 + idx,
    explorerUrl: `https://solscan.io/account/${WALLET_BASE}${idx}`,
  }));
}

function makeFullIntel(traders: readonly TopTraderWire[] | null): TokenIntelPayload {
  return {
    mint: SOL_MINT,
    reviewedSymbol: "SOL",
    assetProfile: "reviewed",
    info: {
      mint: SOL_MINT,
      name: "Solana",
      symbol: "SOL",
      decimals: 9,
      coingeckoCoinId: "solana",
      gtScore: 92,
      gtScoreDetails: { pool: 95, transaction: 91, creation: 88, info: 100, holders: 86 },
      mintAuthority: "no",
      freezeAuthority: "no",
      isHoneypot: "no",
      holdersCount: 1_250_000,
      holderDistribution: { top10Pct: 22.5, next10Pct: 11.5, next20Pct: 9.0, restPct: 57.0 },
      imageUrl: null,
      websites: [],
      twitterHandle: "solana",
      telegramHandle: null,
      discordUrl: null,
      description: null,
      observedAt: NOW,
    },
    holderDistribution: { top10Pct: 22.5, next10Pct: 11.5, next20Pct: 9.0, restPct: 57.0 },
    top10Pct: 22.5,
    top20Pct: 34.0,
    topPoolReserveUsd: 45_000_000,
    poolCount: 12,
    alerts: [],
    riskLevel: "low",
    topTraders: traders,
    topTradersReason: traders === null ? "plan_error" : null,
    smartMoneyAvgEntryUsd: computeSmartMoneyAvgEntryUsd(traders),
    holdersChart:
      traders === null
        ? null
        : {
            days: "30",
            points: [
              { ts: NOW - 30 * 86_400_000, count: 1_100_000 },
              { ts: NOW - 15 * 86_400_000, count: 1_180_000 },
              { ts: NOW, count: 1_250_000 },
            ],
            earliestCount: 1_100_000,
            latestCount: 1_250_000,
            changePct: 13.6,
          },
    holdersChartReason: traders === null ? "plan_error" : null,
    observedAt: NOW,
    reason: null,
  };
}

describe("TokenSmartMoneyMath and TokenSmartMoneyPanel", () => {
  it("computes fail-closed cost-basis delta, >=3 trader avg entry, 4-band segments, and holder SVG trend", () => {
    expect(computeSmartMoneyAvgEntryUsd(makeTraders(2))).toBeNull();
    expect(computeSmartMoneyAvgEntryUsd(makeTraders(3))).toBeGreaterThan(140);
    expect(computeCostBasisDeltaPct(160, 140)).toBeCloseTo(14.2857, 3);
    expect(computeCostBasisDeltaPct(120, 150)).toBeCloseTo(-20, 4);
    expect(computeCostBasisDeltaPct(null, 150)).toBeNull();
    expect(computeCostBasisDeltaPct(160, 0)).toBeNull();

    const bands = buildHolderBandSegments(
      { top10Pct: 22.5, next10Pct: 11.5, next20Pct: 9.0, restPct: 57.0 },
      600,
    );
    expect(bands?.map((b) => b.label)).toEqual(["Top 10", "11-20", "21-40", "Rest"]);
    expect(buildHolderBandSegments(null)).toBeNull();

    const trend = buildHolderTrendGeometry([
      { ts: NOW - 30 * 86_400_000, count: 100 },
      { ts: NOW, count: 120 },
    ]);
    expect(trend?.polyline).toContain(" ");
    expect(trend?.areaPath).toContain("Z");
    expect(buildHolderTrendGeometry([{ ts: NOW, count: 100 }])).toBeNull();
  });

  it("renders all 10 traders, cost-basis delta %, 4-band distribution bar, RugCheck LP lock %, and 30d SVG chart without inline styles", () => {
    const intel = makeFullIntel(makeTraders(10));
    const html = markup(
      <TokenSmartMoneyPanel
        tokenKey={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={160}
        initialIntel={intel}
        initialLpLockedPct={98.4}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("Holder conviction &amp; distribution");
    expect(html).toContain("RugCheck LP locked 98.4%");
    expect(html).toContain("Top 10: 22.5%");
    expect(html).toContain("11-20: 11.5%");
    expect(html).toContain("21-40: 9.0%");
    expect(html).toContain("Rest: 57.0%");
    expect(html).toContain("30d Holder Count Trend");
    expect(html).toContain("+13.6% (30d)");
    expect(html).toContain("<polyline");
    expect(html).toContain("Smart-Money Top 10 Traders");
    expect(html).toContain("Avg entry $");
    expect(html).toContain("Smart Fund A");
    expect(html).toContain(`/wallet/${WALLET_BASE}0`);
    expect(html).toContain(`/wallet/${WALLET_BASE}9`);
    expect(html).toContain(`https://solscan.io/account/${WALLET_BASE}0`);
    expect(html).toContain(`https://solscan.io/account/${WALLET_BASE}9`);
    expect(html).toContain("+14.3%"); // live 160 vs trader 0 avgBuy 140
    expect(html).toContain("−9.1%"); // live 160 vs trader 9 avgBuy 176
    expect(html).toContain("5B / 3S");
  });

  it("fails closed with explicit tier/unavailable notices when Analyst+ endpoints return null, and hides avg entry when < 3 traders", () => {
    const keylessHtml = markup(
      <TokenSmartMoneyPanel
        tokenKey={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={160}
        initialIntel={makeFullIntel(null)}
        initialLpLockedPct={null}
      />,
    );
    expect(keylessHtml).not.toContain(INLINE_ATTR);
    expect(keylessHtml).not.toContain("<table");
    expect(keylessHtml).not.toContain("Avg entry");
    expect(keylessHtml).toContain("Smart-money top traders unavailable for SOL (plan_error)");
    expect(keylessHtml).toContain("30d holder history unavailable for SOL (plan_error)");

    const sparse = makeFullIntel(makeTraders(2));
    expect(resolveSmartMoneyAvgEntryUsd(sparse)).toBeNull();
    const sparseHtml = markup(
      <TokenSmartMoneyPanel
        tokenKey={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={160}
        initialIntel={sparse}
        initialLpLockedPct={null}
      />,
    );
    expect(sparseHtml).toContain("<table");
    expect(sparseHtml).not.toContain("Avg entry");
  });
});
