import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  createMarketChartLoader,
  MARKET_CHART_TTL_MS,
  marketChartRequest,
  parseMarketChart,
} from "./market-chart";

const NOW = unixMs(1_796_904_000_000);

describe("market-chart endpoint", () => {
  it("builds the /coins/{id}/market_chart request cleanly", () => {
    expect(marketChartRequest("solana", "365")).toEqual({
      host: "coins",
      path: "/coins/solana/market_chart",
      query: { vs_currency: "usd", days: "365" },
      endpoint: "CG coins/market_chart",
    });
  });

  it("parses prices, market_caps, and total_volumes sorted oldest-first (allowing 0 volume)", () => {
    const parsed = parseMarketChart(
      {
        prices: [
          [1_796_900_000_000, 56.5],
          [1_796_896_400_000, 55.2],
        ],
        market_caps: [
          [1_796_896_400_000, 0],
          [1_796_900_000_000, 32_000_000_000],
        ],
        total_volumes: [
          [1_796_896_400_000, 0],
          [1_796_900_000_000, 1_500_000_000],
        ],
      },
      "solana",
      "1",
      NOW,
    );
    expect(parsed).toEqual({
      id: "solana",
      days: "1",
      prices: [
        { t: 1_796_896_400_000, v: 55.2 },
        { t: 1_796_900_000_000, v: 56.5 },
      ],
      marketCaps: [{ t: 1_796_900_000_000, v: 32_000_000_000 }],
      totalVolumes: [
        { t: 1_796_896_400_000, v: 0 },
        { t: 1_796_900_000_000, v: 1_500_000_000 },
      ],
      observedAt: NOW,
    });
  });

  it("fails closed on invalid payloads, negative volumes, or non-positive prices", () => {
    expect(parseMarketChart(null, "solana", "1", NOW)).toBeNull();
    expect(parseMarketChart({ prices: [] }, "solana", "1", NOW)).toBeNull();
    expect(parseMarketChart({ prices: [[1_796_900_000_000, 0]] }, "solana", "1", NOW)).toBeNull();
    expect(parseMarketChart({ prices: [[1_796_900_000_000, -5]] }, "solana", "1", NOW)).toBeNull();
    expect(
      parseMarketChart(
        { prices: [[1_796_900_000_000, 10]], market_caps: "bad" },
        "solana",
        "1",
        NOW,
      ),
    ).toBeNull();
    expect(
      parseMarketChart(
        { prices: [[1_796_900_000_000, 10]], total_volumes: [[1_796_900_000_000, -1]] },
        "solana",
        "1",
        NOW,
      ),
    ).toBeNull();
  });

  it("caches in memory up to TTL (<= 24 h), deduplicates concurrent calls, and never caches failures", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let fail = true;
    const call: CgCall = async (): Promise<CgCallResult> => {
      calls += 1;
      if (fail) {
        return {
          ok: false,
          reason: "rate_limited",
          retryAt: unixMs(clock.now() + 60_000),
          errorCode: 429,
        };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          prices: [[1_796_900_000_000, 56.4]],
          market_caps: [[1_796_900_000_000, 33_000_000_000]],
        },
      };
    };

    const load = createMarketChartLoader(call, clock);

    const badId = await load("../bad", "1", "interactive");
    expect(badId).toEqual({ ok: false, reason: "not_found", retryAt: null });
    expect(calls).toBe(0);

    const err = await load("solana", "1", "interactive");
    expect(err.ok).toBe(false);
    expect(calls).toBe(1);

    fail = false;
    const [a, b] = await Promise.all([
      load("solana", "1", "interactive"),
      load("solana", "1", "interactive"),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    // Cache hit within TTL
    clock.advance(MARKET_CHART_TTL_MS["1"] - 1);
    const cached = await load("solana", "1", "interactive");
    expect(cached.ok).toBe(true);
    expect(calls).toBe(2);

    // Expires after TTL
    clock.advance(2);
    const refreshed = await load("solana", "1", "interactive");
    expect(refreshed.ok).toBe(true);
    expect(calls).toBe(3);

    // Every TTL strictly <= 24h
    for (const ttl of Object.values(MARKET_CHART_TTL_MS)) {
      expect(ttl).toBeLessThanOrEqual(24 * 60 * 60_000);
    }
  });
});
