import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { NewsInsightsPage, parseNewsTabFromSearch } from "../news/NewsInsightsPage";
import { AiInsightsRail } from "./AiInsightsRail";
import { MacroRegimeChart } from "./MacroRegimeChart";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import { buildInteractiveMacroPlot, buildMacroDays } from "./macro-regime-geometry";
import {
  buildDualSeriesGeometry,
  fearGreedRegimeLabel,
  formatFundingHourlyBps,
  fundingRegimeLabel,
  isMacroRegimeWire,
  type MacroRegimeWire,
  macroReasonMessage,
  resolveInsightCoinLink,
} from "./macro-regime-types";

const NOW = 1_797_100_000_000;
const DAY_MS = 86_400_000;

const SAMPLE_REGIME: MacroRegimeWire = {
  insights: {
    items: [
      {
        title: "Solana DeFi flows accelerate as Jupiter routing sets weekly high",
        description: "On-chain spot routing and Solana DEX depth climbed across major pairs.",
        relatedCoinIds: ["solana", "jupiter-exchange-solana", "some-offchain-coin"],
        postedAt: NOW - 45 * 60_000,
      },
    ],
    observedAt: NOW,
    reason: null,
  },
  fearGreed: {
    days: "30",
    points: [
      { ts: NOW - 29 * DAY_MS, value: 36, sentiment: "Fear" },
      { ts: NOW - 14 * DAY_MS, value: 51, sentiment: "Neutral" },
      { ts: NOW, value: 68, sentiment: "Greed" },
    ],
    latest: { ts: NOW, value: 68, sentiment: "Greed" },
    regime: "greed",
    observedAt: NOW,
    reason: null,
  },
  marketCap: {
    days: "30",
    points: [
      { ts: NOW - 29 * DAY_MS, value: 2_500_000_000_000 },
      { ts: NOW - 14 * DAY_MS, value: 2_690_000_000_000 },
      { ts: NOW, value: 2_875_000_000_000 },
    ],
    volumes: [],
    change30dPct: 15.0,
    observedAt: NOW,
    reason: null,
  },
  defi: {
    defiMarketCapUsd: 118_500_000_000,
    tradingVolume24hUsd: 9_420_000_000,
    defiDominancePct: 4.12,
    topCoinName: "Lido Staked Ether",
    observedAt: NOW,
  },
  trendingCategories: [
    {
      id: "solana-meme-coins",
      name: "Solana Meme Coins",
      marketCapUsd: 14_200_000_000,
      change24hPct: 11.4,
      volume24hUsd: 3_100_000_000,
    },
  ],
  sectorRotation: [],
  observedAt: NOW,
  source: "coingecko",
};

const DEMO_DEGRADED_REGIME: MacroRegimeWire = {
  ...SAMPLE_REGIME,
  insights: { items: [], observedAt: null, reason: "analyst_tier_required" },
  fearGreed: {
    days: "30",
    points: [],
    latest: null,
    regime: null,
    observedAt: null,
    reason: "analyst_tier_required",
  },
  marketCap: {
    days: "30",
    points: [],
    volumes: [],
    change30dPct: null,
    observedAt: null,
    reason: "analyst_tier_required",
  },
};

describe("macro-regime-types helpers", () => {
  it("validates wire payloads, formats funding/regimes, resolves Solana links, and computes SVG geometry", () => {
    expect(isMacroRegimeWire(SAMPLE_REGIME)).toBe(true);
    expect(isMacroRegimeWire({ observedAt: NOW })).toBe(false);
    expect(fearGreedRegimeLabel("extreme_fear")).toBe("Extreme Fear");
    expect(fearGreedRegimeLabel(null)).toBe("—");
    expect(fundingRegimeLabel("crowded_long")).toBe("Crowded long");
    expect(fundingRegimeLabel("negative_carry")).toBe("Negative carry");
    expect(fundingRegimeLabel("neutral")).toBe("Neutral");
    expect(fundingRegimeLabel("spot_only")).toBe("Spot only");
    expect(formatFundingHourlyBps(0.18)).toBe("+0.18 bps/h");
    expect(formatFundingHourlyBps(-0.07)).toBe("−0.07 bps/h");
    expect(formatFundingHourlyBps(null)).toBe("—");
    expect(macroReasonMessage("analyst_tier_required", "AI Market Insights")).toContain(
      "Analyst tier",
    );

    expect(resolveInsightCoinLink("solana")).toEqual({ label: "SOL", href: "/t/SOL" });
    expect(resolveInsightCoinLink("jupiter-exchange-solana")).toEqual({
      label: "JUP",
      href: "/t/JUP",
    });
    expect(resolveInsightCoinLink("some-offchain-coin").href).toBeNull();

    const geom = buildDualSeriesGeometry(
      SAMPLE_REGIME.marketCap.points,
      SAMPLE_REGIME.fearGreed.points,
    );
    expect(geom.mcapLinePath).toMatch(/^M[\d.]+,[\d.]+ L/);
    expect(geom.fgLinePath).toMatch(/^M[\d.]+,[\d.]+ L/);
    expect(geom.mcapLatestDot).not.toBeNull();
    expect(geom.fgLatestDot).not.toBeNull();

    const emptyGeom = buildDualSeriesGeometry([], []);
    expect(emptyGeom.mcapLinePath).toBeNull();
    expect(emptyGeom.fgLinePath).toBeNull();

    const days30 = buildMacroDays(
      SAMPLE_REGIME.marketCap.points,
      [
        { ts: NOW - 29 * DAY_MS, value: 48_000_000_000 },
        { ts: NOW, value: 62_000_000_000 },
      ],
      SAMPLE_REGIME.fearGreed.points,
      "30d",
    );
    expect(days30).toHaveLength(3);
    const plot = buildInteractiveMacroPlot(days30, 720, 220);
    expect(plot.mcapLinePath).toMatch(/^M[\d.]+,[\d.]+ L/);
    expect(plot.fgLinePath).toMatch(/^M[\d.]+,[\d.]+ L/);
    expect(plot.volBars).toHaveLength(2);
    expect(plot.mcapTicks).toHaveLength(4);
    expect(plot.xLabels.length).toBeGreaterThanOrEqual(2);
  });
});

describe("MacroRegimeChart, AiInsightsRail & /news AI Insights tab SSR", () => {
  it("renders dual-series SVG chart, DeFi pulse, trending categories, and AI insights with zero inline styles", () => {
    const chartHtml = markup(<MacroRegimeChart regime={SAMPLE_REGIME} loading={false} />);
    expect(chartHtml).toContain("Macro cycle regime (30d)");
    expect(chartHtml).toContain('viewBox="0 0 720 220"');
    expect(chartHtml).toContain(">7D<");
    expect(chartHtml).toContain(">14D<");
    expect(chartHtml).toContain(">30D<");
    expect(chartHtml).toContain("F&amp;G 68 · Greed");
    expect(chartHtml).toContain("$9.42B");
    expect(chartHtml).toContain("Lido Staked Ether");
    expect(chartHtml).toContain("Solana Meme Coins");
    expect(chartHtml).not.toMatch(/ style\s*=/);

    const railHtml = markup(
      <AiInsightsRail
        items={SAMPLE_REGIME.insights.items}
        reason={null}
        loading={false}
        nowMs={NOW}
        variant="rail"
      />,
    );
    expect(railHtml).toContain("AI market insights");
    expect(railHtml).toContain("Solana DeFi flows accelerate");
    expect(railHtml).toContain('href="/t/SOL"');
    expect(railHtml).toContain('href="/t/JUP"');
    expect(railHtml).toContain('href="/explore?tab=markets&amp;section=news&amp;feed=insights"');
    expect(railHtml).not.toMatch(/ style\s*=/);

    const terminalHtml = markup(
      <MarketHealthTerminal initialHealth={null} initialMacroRegime={SAMPLE_REGIME} />,
    );
    expect(terminalHtml).toContain("Macro cycle regime (30d)");
    expect(terminalHtml).toContain("AI market insights");
    expect(terminalHtml).toContain("Lido Staked Ether");
    expect(terminalHtml).not.toMatch(/ style\s*=/);
  });

  it("degrades cleanly on Keyless/Demo without synthesizing SVG paths and exposes /news AI Insights tab", () => {
    const degradedChart = markup(
      <MacroRegimeChart regime={DEMO_DEGRADED_REGIME} loading={false} />,
    );
    expect(degradedChart).toContain("CoinGecko Analyst tier API key");
    expect(degradedChart).not.toContain("<path ");
    // Non-Analyst DeFi & trending categories still render.
    expect(degradedChart).toContain("Lido Staked Ether");
    expect(degradedChart).toContain("Solana Meme Coins");
    expect(degradedChart).not.toMatch(/ style\s*=/);

    expect(parseNewsTabFromSearch("?tab=insights")).toBe("insights");
    expect(parseNewsTabFromSearch("?tab=other")).toBe("news");

    const newsInsightsHtml = markup(
      <NewsInsightsPage initialTab="insights" initialMacroRegime={SAMPLE_REGIME} nowMs={NOW} />,
    );
    expect(newsInsightsHtml).toContain('role="tablist"');
    expect(newsInsightsHtml).toContain(">All News</button>");
    expect(newsInsightsHtml).toContain(">AI Insights</button>");
    expect(newsInsightsHtml).toContain("Solana DeFi flows accelerate");
    expect(newsInsightsHtml).not.toMatch(/ style\s*=/);

    const degradedNews = markup(
      <NewsInsightsPage
        initialTab="insights"
        initialMacroRegime={DEMO_DEGRADED_REGIME}
        nowMs={NOW}
      />,
    );
    expect(degradedNews).toContain("AI Market Insights requires a CoinGecko Analyst tier API key.");
    expect(degradedNews).not.toMatch(/ style\s*=/);
  });
});
