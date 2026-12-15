import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import type { MarketCalendarEventWire } from "../../markets/calendar-model";
import { ChartEventPopover } from "./ChartEventMarkers";
import { projectChartEventClusters } from "./chart-events";
import { MultiRangeChart } from "./MultiRangeChart";
import type { TokenChartResponse } from "./types";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const BASE_T = Date.UTC(2026, 11, 15, 0, 0, 0);

const SAMPLE_EVENTS: readonly MarketCalendarEventWire[] = [
  {
    id: "news:a",
    kind: "news",
    title: "Solana Firedancer mainnet upgrade live",
    url: "https://example.com/firedancer",
    sourceName: "CoinDesk",
    author: "Alice",
    imageUrl: "https://assets.coingecko.com/articles/images/1/large/a.png",
    timestamp: BASE_T + 3 * 3_600_000,
    dayKey: "2026-12-15",
    solana: true,
    tokens: [{ symbol: "SOL", name: "Solana", mint: SOL_MINT, coingeckoId: "solana" }],
  },
  {
    id: "news:b",
    kind: "news",
    title: "Solana DEX volume tops $5B daily",
    url: "https://example.com/dex-vol",
    sourceName: "Blockworks",
    author: null,
    imageUrl: null,
    timestamp: BASE_T + 3 * 3_600_000 + 600_000,
    dayKey: "2026-12-15",
    solana: true,
    tokens: [{ symbol: "SOL", name: "Solana", mint: SOL_MINT, coingeckoId: "solana" }],
  },
  {
    id: "listing:c",
    kind: "listing",
    title: "Solana (SOL) milestone listing",
    url: "https://www.coingecko.com/en/coins/solana",
    sourceName: "CoinGecko Listings",
    author: null,
    imageUrl: null,
    timestamp: BASE_T + 18 * 3_600_000,
    dayKey: "2026-12-15",
    solana: true,
    tokens: [{ symbol: "SOL", name: "Solana", mint: SOL_MINT, coingeckoId: "solana" }],
  },
];

const SAMPLE_CHART: TokenChartResponse = {
  mint: SOL_MINT,
  range: "1D",
  source: "coingecko",
  poolAddress: null,
  observedAt: unixMs(BASE_T + 24 * 3_600_000),
  candles: Array.from({ length: 25 }, (_, i) => ({
    t: BASE_T + i * 3_600_000,
    o: 180 + i * 0.2,
    h: 181 + i * 0.2,
    l: 179 + i * 0.2,
    c: 180.5 + i * 0.2,
    v: 1_000_000,
  })),
  priceSeries: Array.from({ length: 25 }, (_, i) => ({
    t: BASE_T + i * 3_600_000,
    p: 180.5 + i * 0.2,
  })),
  reason: null,
};

describe("Token chart event markers and popover", () => {
  it("projects and clusters nearby events inside the visible timeframe", () => {
    const pts = Array.from({ length: 25 }, (_, i) => ({
      t: BASE_T + i * 3_600_000,
      x: 12 + (i / 24) * 800,
      y: 120,
    }));
    const clusters = projectChartEventClusters(SAMPLE_EVENTS, pts, 12, 812, 28);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]?.events).toHaveLength(2);
    expect(clusters[1]?.hasListing).toBe(true);
  });

  it("renders circular event pins on MultiRangeChart and event details in ChartEventPopover without inline styles", () => {
    const html = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        initialData={SAMPLE_CHART}
        initialEvents={SAMPLE_EVENTS}
      />,
    );
    expect(html).toContain('aria-label="Token news and catalyst markers"');
    expect(html).toContain("Events (2)");
    expect(html).not.toMatch(/ style\s*=/);

    const pts = SAMPLE_CHART.candles.map((c, i) => ({ t: c.t, x: 12 + i * 30, y: 100 }));
    const clusters = projectChartEventClusters(SAMPLE_EVENTS, pts, 12, 732, 28);
    const popHtml = markup(
      <ChartEventPopover
        symbol="SOL"
        clusters={clusters}
        selectedIndex={0}
        onSelectIndex={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(popHtml).toContain("Solana Firedancer mainnet upgrade live");
    expect(popHtml).toContain("Solana DEX volume tops $5B daily");
    expect(popHtml).toContain("CoinDesk");
    expect(popHtml).not.toMatch(/ style\s*=/);
  });
});
