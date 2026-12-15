import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  createMacroRegimeRoute,
  MACRO_REGIME_FRESH_MS,
  MACRO_REGIME_PATH,
  MACRO_REGIME_STALE_MS,
} from "./macro-regime";
import {
  classifyFearGreedRegime,
  classifyFundingRegime,
  computeChange30dPct,
  normalizePerpBaseSymbol,
} from "./macro-regime-rotation";
import type { MacroRegimeResponse, PerpVenueBatchLike } from "./macro-regime-types";

const NOW = unixMs(1_797_100_000_000);
const DAY_MS = 86_400_000;

function makeSetup(
  opts: {
    planErrorAnalyst?: boolean;
    failAll?: boolean;
    omitPerps?: boolean;
    perpBatches?: readonly PerpVenueBatchLike[];
  } = {},
) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  let insightsCalls = 0;

  const route = createMacroRegimeRoute({
    clock,
    cache,
    coingecko: {
      marketInsights: async () => {
        insightsCalls += 1;
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        if (opts.planErrorAnalyst) return { ok: false, reason: "plan_error", retryAt: null };
        return {
          ok: true,
          value: {
            observedAt: NOW,
            items: [
              {
                title: "Solana meme coin volumes surge led by BONK and WIF",
                description: "Spot and perp flows rotate into Solana meme coins.",
                relatedCoinIds: ["solana", "bonk", "dogwifcoin"],
                postedAt: unixMs(NOW - 3_600_000),
              },
              {
                title: "Jupiter and Raydium drive record Solana DEX throughput",
                description: "DeFi routing volumes climb across Solana liquidity venues.",
                relatedCoinIds: ["solana", "jupiter-exchange-solana"],
                postedAt: unixMs(NOW - 7_200_000),
              },
            ],
          },
        };
      },
      globalFearGreedChart: async (days = "30") => {
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        if (opts.planErrorAnalyst) return { ok: false, reason: "plan_error", retryAt: null };
        const points = [
          { ts: unixMs(NOW - 29 * DAY_MS), value: 38, sentiment: "Fear" },
          { ts: unixMs(NOW - 14 * DAY_MS), value: 52, sentiment: "Neutral" },
          { ts: NOW, value: 68, sentiment: "Greed" },
        ];
        return {
          ok: true,
          value: { days, points, latest: points.at(-1) ?? null, observedAt: NOW },
        };
      },
      globalMarketCapChart: async (days = "30") => {
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        if (opts.planErrorAnalyst) return { ok: false, reason: "plan_error", retryAt: null };
        return {
          ok: true,
          value: {
            days,
            marketCaps: [
              { ts: unixMs(NOW - 29 * DAY_MS), value: 2_500_000_000_000 },
              { ts: unixMs(NOW - 14 * DAY_MS), value: 2_680_000_000_000 },
              { ts: NOW, value: 2_875_000_000_000 },
            ],
            volumes: [
              { ts: unixMs(NOW - 29 * DAY_MS), value: 90_000_000_000 },
              { ts: NOW, value: 124_000_000_000 },
            ],
            observedAt: NOW,
          },
        };
      },
      trending: async () => {
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            observedAt: NOW,
            coins: [],
            categories: [
              {
                id: "solana-meme-coins",
                name: "Solana Meme Coins",
                marketCapUsd: 14_200_000_000,
                change24hPct: 11.4,
                volume24hUsd: 3_100_000_000,
              },
              {
                id: "decentralized-finance-defi",
                name: "Decentralized Finance (DeFi)",
                marketCapUsd: 112_000_000_000,
                change24hPct: 4.2,
                volume24hUsd: 8_900_000_000,
              },
            ],
          },
        };
      },
      defiMarket: async () => {
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            defiMarketCapUsd: 118_500_000_000,
            tradingVolume24hUsd: 9_420_000_000,
            defiDominancePct: 4.12,
            topCoinName: "Lido Staked Ether",
            observedAt: NOW,
          },
        };
      },
    },
    ...(opts.omitPerps
      ? {}
      : {
          listPerps: async () =>
            opts.perpBatches ?? [
              {
                ok: true,
                markets: [
                  { symbol: "SOL-PERP", fundingRateHourlyBps: 0.08 },
                  { symbol: "JUP-USD", fundingRateHourlyBps: 0.04 },
                  { symbol: "1000BONK-PERP", fundingRateHourlyBps: 0.24 },
                  { symbol: "WIF", fundingRateHourlyBps: 0.18 },
                  { symbol: "BTC-PERP", fundingRateHourlyBps: -0.09 },
                  { symbol: "ETH-PERP", fundingRateHourlyBps: -0.07 },
                ],
              },
              {
                ok: true,
                markets: [{ symbol: "SOL", fundingRateHourlyBps: 0.12 }],
              },
              { ok: false },
            ],
        }),
  });

  return {
    route,
    app: routeHarness([route], { clock, log, timers }),
    getInsightsCalls: () => insightsCalls,
  };
}

describe("macro-regime pure classifiers", () => {
  it("classifies Fear & Greed bands, funding regimes, perp symbols, and 30d market cap delta", () => {
    expect(classifyFearGreedRegime(18)).toBe("extreme_fear");
    expect(classifyFearGreedRegime(35)).toBe("fear");
    expect(classifyFearGreedRegime(50)).toBe("neutral");
    expect(classifyFearGreedRegime(66)).toBe("greed");
    expect(classifyFearGreedRegime(82)).toBe("extreme_greed");
    expect(classifyFearGreedRegime(null)).toBeNull();

    expect(classifyFundingRegime(0.2)).toBe("crowded_long");
    expect(classifyFundingRegime(0.05)).toBe("neutral");
    expect(classifyFundingRegime(-0.08)).toBe("negative_carry");
    expect(classifyFundingRegime(null)).toBe("spot_only");

    expect(normalizePerpBaseSymbol("SOL-PERP")).toBe("SOL");
    expect(normalizePerpBaseSymbol("1000BONK-USD")).toBe("BONK");
    expect(normalizePerpBaseSymbol("kPEPE/USDT")).toBe("PEPE");

    expect(
      computeChange30dPct([
        { ts: unixMs(NOW - DAY_MS), value: 2_000 },
        { ts: NOW, value: 2_300 },
      ]),
    ).toBe(15);
    expect(computeChange30dPct([])).toBeNull();
  });

  it("enforces Rule 13 memory-only TTL <= 24 h", () => {
    expect(MACRO_REGIME_FRESH_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
    expect(MACRO_REGIME_STALE_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});

describe("GET /api/v1/market/macro-regime", () => {
  it("declares access=public and returns 30d macro cycle, AI insights, DeFi pulse, trending categories, and sector rotation", async () => {
    const { route, app, getInsightsCalls } = makeSetup();
    expect(route.access).toBe("public");

    const res = await app.fetch(MACRO_REGIME_PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as MacroRegimeResponse;

    expect(body.source).toBe("coingecko");
    expect(body.insights.reason).toBeNull();
    expect(body.insights.items).toHaveLength(2);
    expect(body.fearGreed.latest?.value).toBe(68);
    expect(body.fearGreed.regime).toBe("greed");
    expect(body.marketCap.points).toHaveLength(3);
    expect(body.marketCap.change30dPct).toBe(15);
    expect(body.defi?.tradingVolume24hUsd).toBe(9_420_000_000);
    expect(body.defi?.topCoinName).toBe("Lido Staked Ether");
    expect(body.trendingCategories).toHaveLength(2);

    // Sector rotation cross-reference: meme is trending + crowded long + catalyst headline.
    const meme = body.sectorRotation.find((s) => s.categoryId === "meme");
    expect(meme?.trending).toBe(true);
    expect(meme?.matchedTrendingCategory?.id).toBe("solana-meme-coins");
    expect(meme?.catalystHeadline).toContain("BONK");
    expect(meme?.fundingRegime).toBe("crowded_long");
    expect(meme?.avgFundingHourlyBps).toBeCloseTo(0.21, 4);
    expect(meme?.perpMarketCount).toBe(2);

    // Token sector: SOL mean((0.08+0.12)/2)=0.10, JUP=0.04 => mean=0.07 -> neutral.
    const token = body.sectorRotation.find((s) => s.categoryId === "token");
    expect(token?.trending).toBe(true);
    expect(token?.fundingRegime).toBe("neutral");
    expect(token?.avgFundingHourlyBps).toBeCloseTo(0.07, 4);

    // Wrapped sector: BTC=-0.09, ETH=-0.07 => mean=-0.08 -> negative_carry.
    const wrapped = body.sectorRotation.find((s) => s.categoryId === "wrapped");
    expect(wrapped?.fundingRegime).toBe("negative_carry");
    expect(wrapped?.avgFundingHourlyBps).toBeCloseTo(-0.08, 4);

    // Commodity sector has no perp match -> fails closed to null ("spot_only"), never 0%.
    const commodity = body.sectorRotation.find((s) => s.categoryId === "commodity");
    expect(commodity?.avgFundingHourlyBps).toBeNull();
    expect(commodity?.annualizedFundingPct).toBeNull();
    expect(commodity?.fundingRegime).toBe("spot_only");
    expect(commodity?.perpMarketCount).toBe(0);

    // Second request hits SWR cache without re-invoking CoinGecko loaders.
    const cached = await app.fetch(MACRO_REGIME_PATH);
    expect(cached.status).toBe(200);
    expect(getInsightsCalls()).toBe(1);
  });

  it("degrades Analyst+ endpoints cleanly with analyst_tier_required on Keyless/Demo without synthesizing points", async () => {
    const { app } = makeSetup({ planErrorAnalyst: true, omitPerps: true });
    const res = await app.fetch(MACRO_REGIME_PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as MacroRegimeResponse;

    expect(body.source).toBe("coingecko");
    expect(body.insights).toEqual({
      items: [],
      observedAt: null,
      reason: "analyst_tier_required",
    });
    expect(body.fearGreed).toEqual({
      days: "30",
      points: [],
      latest: null,
      regime: null,
      observedAt: null,
      reason: "analyst_tier_required",
    });
    expect(body.marketCap).toEqual({
      days: "30",
      points: [],
      volumes: [],
      change30dPct: null,
      observedAt: null,
      reason: "analyst_tier_required",
    });
    // Non-Analyst feeds still serve cleanly.
    expect(body.defi?.topCoinName).toBe("Lido Staked Ether");
    expect(body.trendingCategories).toHaveLength(2);
    // Every sector fails closed to spot_only when perps are omitted.
    expect(body.sectorRotation.every((s) => s.avgFundingHourlyBps === null)).toBe(true);
    expect(body.sectorRotation.every((s) => s.fundingRegime === "spot_only")).toBe(true);
  });

  it("returns no-store and source=null when every CoinGecko endpoint is unreachable", async () => {
    const { app } = makeSetup({ failAll: true, omitPerps: true });
    const res = await app.fetch(MACRO_REGIME_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as MacroRegimeResponse;
    expect(body.source).toBeNull();
    expect(body.defi).toBeNull();
    expect(body.trendingCategories).toEqual([]);
    expect(body.insights.reason).toBe("unreachable");
  });
});
