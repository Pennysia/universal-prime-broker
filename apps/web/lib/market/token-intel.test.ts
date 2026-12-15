import { centiBps } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import {
  clearTokenIntelCache,
  computeOrderUsd,
  evaluateLiveOrderAlerts,
  fetchTokenIntelCached,
  type TokenIntelPayload,
} from "./token-intel";

const SAMPLE_INTEL: TokenIntelPayload = {
  mint: "So11111111111111111111111111111111111111112",
  info: {
    mint: "So11111111111111111111111111111111111111112",
    name: "Solana",
    symbol: "SOL",
    decimals: 9,
    coingeckoCoinId: "solana",
    gtScore: 91,
    gtScoreDetails: { pool: 94, transaction: 92, creation: 90, info: 100, holders: 80 },
    mintAuthority: "no",
    freezeAuthority: "no",
    isHoneypot: "no",
    holdersCount: 1_000_000,
    holderDistribution: { top10Pct: 24, next10Pct: 11, next20Pct: 8, restPct: 57 },
    imageUrl: null,
    websites: [],
    twitterHandle: "solana",
    telegramHandle: null,
    discordUrl: null,
    description: null,
    observedAt: 1_797_000_000_000,
  },
  top10Pct: 24,
  top20Pct: 35,
  topPoolReserveUsd: 100_000,
  poolCount: 8,
  alerts: [],
  riskLevel: "low",
  observedAt: 1_797_000_000_000,
  reason: null,
};

describe("token-intel client cache & live during-trade alerts", () => {
  it("deduplicates concurrent requests and caches successful payloads in memory", async () => {
    clearTokenIntelCache();
    let calls = 0;
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(SAMPLE_INTEL), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const [a, b] = await Promise.all([
      fetchTokenIntelCached("SOL", fakeFetch),
      fetchTokenIntelCached("SOL", fakeFetch),
    ]);
    expect(a?.mint).toBe(SAMPLE_INTEL.mint);
    expect(b?.mint).toBe(SAMPLE_INTEL.mint);
    expect(calls).toBe(1);

    const c = await fetchTokenIntelCached("SOL", fakeFetch);
    expect(c?.info?.gtScore).toBe(91);
    expect(calls).toBe(1);

    // Subsequent lookup by canonical mint reuses the cached entry with zero extra fetches.
    const d = await fetchTokenIntelCached(SAMPLE_INTEL.mint, fakeFetch);
    expect(d?.info?.gtScore).toBe(91);
    expect(calls).toBe(1);

    // Deep 7d vs 30d queries use distinct URLs and separate memory cache slots.
    const urls: string[] = [];
    const trackingFetch: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_INTEL), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    await fetchTokenIntelCached("SOL", trackingFetch, { deep: true, days: "7" });
    await fetchTokenIntelCached("SOL", trackingFetch, { deep: true, days: "30" });
    await fetchTokenIntelCached(SAMPLE_INTEL.mint, trackingFetch, { deep: true, days: "30" });
    expect(urls).toEqual([
      "/api/v1/tokens/SOL/intel?deep=1",
      "/api/v1/tokens/SOL/intel?deep=1&days=30",
    ]);
  });

  it("evaluates order size vs pool reserve, volatility, slippage, reference bps, and perp leverage", () => {
    const spotAlerts = evaluateLiveOrderAlerts({
      intel: SAMPLE_INTEL,
      orderUsd: 8_000, // 8% of $100K pool -> danger
      slippageBps: 450, // > 300 bps -> warn
      change24hPct: 18.4, // >= 15% -> warn
      isPerp: false,
      leverage: 1,
      vsMarketCentiBps: centiBps(14_000n), // >= 100 bps behind ref -> warn
    });
    expect(spotAlerts.map((a) => a.code)).toEqual([
      "order_size_high_impact",
      "high_24h_volatility",
      "wide_slippage",
      "quote_lags_reference",
    ]);

    const beatAlerts = evaluateLiveOrderAlerts({
      intel: SAMPLE_INTEL,
      orderUsd: 500,
      slippageBps: 25,
      change24hPct: -13.2,
      isPerp: false,
      leverage: 1,
      vsMarketCentiBps: centiBps(-2_200n),
    });
    expect(beatAlerts.map((a) => a.code)).toEqual([
      "tight_slippage_volatile",
      "quote_beats_reference",
    ]);

    const perpAlerts = evaluateLiveOrderAlerts({
      intel: SAMPLE_INTEL,
      orderUsd: 2_000,
      slippageBps: 50,
      change24hPct: 12.5,
      isPerp: true,
      leverage: 10,
      vsMarketCentiBps: null,
    });
    expect(perpAlerts.map((a) => a.code)).toEqual(["perp_leverage_volatility"]);
    expect(computeOrderUsd(true, "2.5", 200, undefined, 1)).toBe(500);
    expect(computeOrderUsd(true, "0.0000005", 200, undefined, 1)).toBeCloseTo(0.0001, 6);
    expect(computeOrderUsd(true, "1.123456789123", 100, undefined, 1)).toBeCloseTo(112.3456789, 5);
    expect(computeOrderUsd(false, "", null, "250", 4)).toBe(1000);
  });
});
