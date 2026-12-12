import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallRequest } from "../call";
import {
  CATEGORY_MARKETS_TTL_MS,
  categoryMarketsRequest,
  createCategoryMarketsLoader,
  isValidCategorySlug,
  parseCategoryMarkets,
} from "./market-health";

const NOW = unixMs(1_797_000_000_000);

describe("CoinGecko categoryMarkets endpoint", () => {
  it("builds valid global and category market requests", () => {
    const globalReq = categoryMarketsRequest({});
    expect(globalReq.host).toBe("coins");
    expect(globalReq.path).toBe("/coins/markets");
    expect(globalReq.query["per_page"]).toBe("100");
    expect(globalReq.query["category"]).toBeUndefined();
    expect(globalReq.query["price_change_percentage"]).toBe("1h,24h,7d");
    expect(globalReq.query["sparkline"]).toBe("false");

    const catReq = categoryMarketsRequest({ category: "layer-1" });
    expect(catReq.query["category"]).toBe("layer-1");
    expect(catReq.query["per_page"]).toBe("60");
  });

  it("parses athChangePct, 24h range, changes, and strips non-CG image URLs without synthesizing", () => {
    const parsed = parseCategoryMarkets([
      {
        id: "bitcoin",
        symbol: "btc",
        name: "Bitcoin",
        image: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png",
        current_price: 92_500,
        price_change_percentage_1h_in_currency: 0.45,
        price_change_percentage_24h_in_currency: 3.12,
        price_change_percentage_7d_in_currency: 8.5,
        market_cap: 1_820_000_000_000,
        market_cap_rank: 1,
        total_volume: 42_000_000_000,
        high_24h: 93_100,
        low_24h: 89_500,
        ath_change_percentage: -4.2,
        last_updated: "2026-12-12T10:00:00.000Z",
      },
      {
        id: "partial-coin",
        symbol: "prt",
        name: "Partial",
        image: "https://evil.example/logo.png",
        current_price: 0,
        price_change_percentage_24h: -2.1,
        market_cap: null,
        total_volume: null,
        ath_change_percentage: null,
      },
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]).toEqual({
      id: "bitcoin",
      symbol: "BTC",
      name: "Bitcoin",
      logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png",
      priceUsd: 92_500,
      change1hPct: 0.45,
      change24hPct: 3.12,
      change7dPct: 8.5,
      marketCapUsd: 1_820_000_000_000,
      marketCapRank: 1,
      volume24hUsd: 42_000_000_000,
      high24hUsd: 93_100,
      low24hUsd: 89_500,
      athChangePct: -4.2,
      observedAt: unixMs(Date.parse("2026-12-12T10:00:00.000Z")),
    });
    expect(parsed?.[1]).toMatchObject({
      id: "partial-coin",
      symbol: "PRT",
      logoUrl: null,
      priceUsd: null,
      change1hPct: null,
      change24hPct: -2.1,
      marketCapUsd: null,
      volume24hUsd: null,
      athChangePct: null,
    });
    expect(parseCategoryMarkets({ not: "array" })).toBeNull();
  });

  it("caches per category key within TTL, deduplicates in-flight calls, and never caches failures", async () => {
    const clock = fixedClock(NOW);
    const seen: CgCallRequest[] = [];
    let shouldFail = true;
    const call: CgCall = async (req) => {
      seen.push(req);
      if (shouldFail) {
        return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: [
          {
            id: "solana",
            symbol: "sol",
            name: "Solana",
            current_price: 185,
            price_change_percentage_24h_in_currency: 4.2,
            market_cap: 88_000_000_000,
            total_volume: 4_500_000_000,
            ath_change_percentage: -8.1,
          },
        ],
      };
    };

    const load = createCategoryMarketsLoader(call, clock);

    // Rejects invalid slugs without calling upstream.
    expect(isValidCategorySlug("../etc")).toBe(false);
    const bad = await load({ category: "../etc" }, "interactive");
    expect(bad).toEqual({ ok: false, reason: "bad_response", retryAt: null });
    expect(seen).toHaveLength(0);

    // Failure is never cached.
    const failed = await load({ category: "layer-1" }, "interactive");
    expect(failed.ok).toBe(false);
    expect(seen).toHaveLength(1);

    // Concurrent calls share one flight and populate cache.
    shouldFail = false;
    const [a, b] = await Promise.all([
      load({ category: "layer-1" }, "interactive"),
      load({ category: "layer-1" }, "interactive"),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(seen).toHaveLength(2);

    // Cached hit before TTL.
    clock.advance(CATEGORY_MARKETS_TTL_MS - 1_000);
    const cached = await load({ category: "layer-1" }, "interactive");
    expect(cached.ok).toBe(true);
    expect(seen).toHaveLength(2);

    // Refetches after TTL expiry.
    clock.advance(2_000);
    const fresh = await load({ category: "layer-1" }, "interactive");
    expect(fresh.ok).toBe(true);
    expect(seen).toHaveLength(3);
  });
});
