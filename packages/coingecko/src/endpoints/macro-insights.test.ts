import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createFearGreedChartLoader,
  createGlobalMarketCapChartLoader,
  createMarketInsightsLoader,
  fearGreedChartRequest,
  GLOBAL_CHART_TTL_MS,
  globalMarketCapChartRequest,
  MARKET_INSIGHTS_TTL_MS,
  marketInsightsRequest,
  parseFearGreedChart,
  parseGlobalMarketCapChart,
  parseMarketInsights,
} from "./macro-insights";

const NOW = unixMs(1_797_000_000_000);

const INSIGHTS_BODY = [
  {
    title: "Solana Liquidity Expansion",
    description: "DEX volumes increased across major Solana pools.",
    related_coin_ids: ["solana", "jupiter-exchange-solana"],
    posted_at: "2026-12-15T10:00:00Z",
  },
];

const FEAR_GREED_BODY = {
  fear_and_greed: [
    [1_796_900_000_000, 62, "greed"],
    [1_796_800_000_000, 44, "fear"],
  ],
};

const MCAP_BODY = {
  market_cap_chart: {
    market_cap: [
      [1_796_800_000_000, 2_500_000_000_000],
      [1_796_900_000_000, 2_650_000_000_000],
    ],
    volume: [
      [1_796_800_000_000, 70_000_000_000],
      [1_796_900_000_000, 74_000_000_000],
    ],
  },
};

describe("coingecko macro-insights endpoints", () => {
  it("builds Analyst Pro coins-host requests for insights and global charts", () => {
    expect(routeOf("analyst", marketInsightsRequest())).toBe(
      "GET https://pro-api.coingecko.com/api/v3/insights",
    );
    expect(routeOf("analyst", fearGreedChartRequest("90"))).toBe(
      "GET https://pro-api.coingecko.com/api/v3/global/fear_and_greed_chart?days=90",
    );
    expect(routeOf("analyst", globalMarketCapChartRequest("30"))).toBe(
      "GET https://pro-api.coingecko.com/api/v3/global/market_cap_chart?days=30&vs_currency=usd",
    );
  });

  it("parses insights, fear-and-greed chart, and market-cap chart strictly", () => {
    const ins = parseMarketInsights(INSIGHTS_BODY, NOW);
    expect(ins?.items[0]).toEqual({
      title: "Solana Liquidity Expansion",
      description: "DEX volumes increased across major Solana pools.",
      relatedCoinIds: ["solana", "jupiter-exchange-solana"],
      postedAt: unixMs(Date.parse("2026-12-15T10:00:00Z")),
    });
    expect(parseMarketInsights({}, NOW)).toBeNull();

    const fg = parseFearGreedChart("30", FEAR_GREED_BODY, NOW);
    expect(fg?.points.map((p) => p.value)).toEqual([44, 62]);
    expect(fg?.latest?.sentiment).toBe("greed");
    expect(
      parseFearGreedChart("30", { fear_and_greed: [[1_796_800_000_000, 120, "bad"]] }, NOW),
    ).toBeNull();

    const mc = parseGlobalMarketCapChart("30", MCAP_BODY, NOW);
    expect(mc?.marketCaps).toHaveLength(2);
    expect(mc?.volumes).toHaveLength(2);
    expect(parseGlobalMarketCapChart("30", {}, NOW)).toBeNull();
  });

  it("caches insights for 15m and global charts for 1h", async () => {
    let insCalls = 0;
    let fgCalls = 0;
    let mcCalls = 0;
    const h = harness("analyst", {
      [routeOf("analyst", marketInsightsRequest())]: () => {
        insCalls += 1;
        return { json: INSIGHTS_BODY };
      },
      [routeOf("analyst", fearGreedChartRequest("30"))]: () => {
        fgCalls += 1;
        return { json: FEAR_GREED_BODY };
      },
      [routeOf("analyst", globalMarketCapChartRequest("30"))]: () => {
        mcCalls += 1;
        return { json: MCAP_BODY };
      },
    });
    const loadIns = createMarketInsightsLoader(h.call, h.clock);
    const loadFg = createFearGreedChartLoader(h.call, h.clock);
    const loadMc = createGlobalMarketCapChartLoader(h.call, h.clock);

    await Promise.all([loadIns(), loadIns()]);
    await Promise.all([loadFg("30"), loadFg("30")]);
    await Promise.all([loadMc("30"), loadMc("30")]);
    expect([insCalls, fgCalls, mcCalls]).toEqual([1, 1, 1]);

    h.clock.advance(MARKET_INSIGHTS_TTL_MS);
    await Promise.all([loadIns(), loadFg("30"), loadMc("30")]);
    expect([insCalls, fgCalls, mcCalls]).toEqual([2, 1, 1]);

    h.clock.advance(GLOBAL_CHART_TTL_MS);
    await Promise.all([loadFg("30"), loadMc("30")]);
    expect([fgCalls, mcCalls]).toEqual([2, 2]);
    expect(GLOBAL_CHART_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
