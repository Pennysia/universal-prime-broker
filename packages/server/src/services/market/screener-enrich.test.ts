import type {
  ScreenedSolanaPool,
  SolanaPoolScreenerQuery,
} from "@upb/coingecko/endpoints/pools-screener";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  computeBuyerSellerRatio,
  computeFdvToReserve,
  computeVolAcceleration1h,
  enrichScreenedPool,
} from "./screener-enrich";
import { screenerQueryCacheKey, screenerQuerySchema } from "./screener-logic";
import { createScreenerRoutes, SCREENER_PATH, type ScreenerRouteResponse } from "./screener-routes";

const NOW = unixMs(1_797_100_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

function makePool(overrides: Partial<ScreenedSolanaPool> = {}): ScreenedSolanaPool {
  return {
    poolAddress: POOL_ADDR,
    name: "SOL / USDC",
    dex: "orca",
    priceUsd: 185.2,
    change5mPct: 1.4,
    change1hPct: 5.2,
    change6hPct: 4.0,
    change24hPct: 8.1,
    volume1hUsd: 1_500_000,
    volume24hUsd: 12_000_000,
    reserveUsd: 3_000_000,
    fdvUsd: 90_000_000,
    marketCapUsd: 82_000_000,
    buys1h: 120,
    sells1h: 45,
    buys24h: 700,
    sells24h: 300,
    buyers24h: 400,
    sellers24h: 200,
    poolCreatedAt: new Date(NOW - 48 * 3_600_000).toISOString(),
    baseTokenMint: SOL_MINT,
    quoteTokenMint: USDC_MINT,
    ...overrides,
  };
}

describe("screener derived alpha metrics, hidden fields, and buys24hMin", () => {
  it("computes volAcceleration1h, buyerSellerRatio, and fdvToReserve and fails closed to null", () => {
    // 1.5M / (12M / 24) = 1.5M / 500K = 3.0
    expect(computeVolAcceleration1h(1_500_000, 12_000_000)).toBe(3);
    expect(computeBuyerSellerRatio(400, 200)).toBe(2);
    expect(computeFdvToReserve(90_000_000, 3_000_000)).toBe(30);

    // Zero, negative, null, undefined, NaN, Infinity inputs must NEVER return 0, NaN, or Infinity.
    for (const bad of [null, undefined, 0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeVolAcceleration1h(bad, 12_000_000)).toBeNull();
      expect(computeVolAcceleration1h(1_500_000, bad)).toBeNull();
      expect(computeBuyerSellerRatio(bad, 200)).toBeNull();
      expect(computeBuyerSellerRatio(400, bad)).toBeNull();
      expect(computeFdvToReserve(bad, 3_000_000)).toBeNull();
      expect(computeFdvToReserve(90_000_000, bad)).toBeNull();
    }

    // Tiny positive ratio must not round down to 0
    const tiny = computeFdvToReserve(1, 10_000_000);
    expect(tiny).not.toBeNull();
    expect(tiny).toBeGreaterThan(0);
  });

  it("preserves all 9 CoinGecko fields and attaches derived metrics on enrichScreenedPool", () => {
    const reviewed = new Map(REVIEWED_TOKENS.map((t) => [t.mint as string, t]));
    const full = enrichScreenedPool(makePool(), reviewed, NOW);
    expect(full.change5mPct).toBe(1.4);
    expect(full.change6hPct).toBe(4.0);
    expect(full.volume1hUsd).toBe(1_500_000);
    expect(full.buys1h).toBe(120);
    expect(full.sells1h).toBe(45);
    expect(full.fdvUsd).toBe(90_000_000);
    expect(full.marketCapUsd).toBe(82_000_000);
    expect(full.sellers24h).toBe(200);
    expect(full.quoteTokenMint).toBe(USDC_MINT);
    expect(full.volAcceleration1h).toBe(3);
    expect(full.buyerSellerRatio).toBe(2);
    expect(full.fdvToReserve).toBe(30);

    // Missing optional fields normalize to null and derived metrics fail closed to null.
    const {
      volume1hUsd: _v,
      buys1h: _b,
      sells1h: _s,
      ...baseWithoutOptional
    } = makePool({
      sellers24h: 0,
      reserveUsd: 0,
      fdvUsd: null,
      marketCapUsd: null,
    });
    const sparse = enrichScreenedPool(baseWithoutOptional, reviewed, NOW);
    expect(sparse.volume1hUsd).toBeNull();
    expect(sparse.buys1h).toBeNull();
    expect(sparse.sells1h).toBeNull();
    expect(sparse.volAcceleration1h).toBeNull();
    expect(sparse.buyerSellerRatio).toBeNull();
    expect(sparse.fdvToReserve).toBeNull();
  });

  it("wires buys24hMin and new alpha presets through screenerQuerySchema, cache key, and route", async () => {
    const parsed = screenerQuerySchema.parse({ preset: "surge_1h", buys24hMin: "350" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.preset).toBe("surge_1h");
    expect(parsed.value.query.buys24hMin).toBe(350);

    // Invalid buys24hMin fails validation.
    expect(screenerQuerySchema.parse({ buys24hMin: "0" }).ok).toBe(false);
    expect(screenerQuerySchema.parse({ buys24hMin: "-5" }).ok).toBe(false);
    expect(screenerQuerySchema.parse({ buys24hMin: "abc" }).ok).toBe(false);

    // Cache key distinguishes buys24hMin values.
    const a = screenerQuerySchema.parse({ preset: "custom", buys24hMin: "100" });
    const b = screenerQuerySchema.parse({ preset: "custom", buys24hMin: "200" });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(screenerQueryCacheKey(a.value)).not.toBe(screenerQueryCacheKey(b.value));
    }

    // End-to-end route forwards buys24hMin to solanaPoolScreener and returns all fields.
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const seen: SolanaPoolScreenerQuery[] = [];
    const routes = createScreenerRoutes({
      clock,
      cache,
      tokens: REVIEWED_TOKENS,
      coingecko: {
        solanaPoolScreener: {
          async screen(q) {
            seen.push(q);
            return { ok: true, value: [makePool()] };
          },
        },
      },
    });
    const app = routeHarness(routes, { clock, log, timers });

    const res1 = await app.fetch(`${SCREENER_PATH}?preset=surge_1h&buys24hMin=420`);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as ScreenerRouteResponse;
    expect(seen[0]?.buys24hMin).toBe(420);
    expect(body1.pools[0]?.volAcceleration1h).toBe(3);
    expect(body1.pools[0]?.buyerSellerRatio).toBe(2);
    expect(body1.pools[0]?.fdvToReserve).toBe(30);
    expect(body1.pools[0]?.volume1hUsd).toBe(1_500_000);
    expect(body1.pools[0]?.buys1h).toBe(120);
    expect(body1.pools[0]?.sells1h).toBe(45);

    const res2 = await app.fetch(`${SCREENER_PATH}?preset=breakout_5m`);
    expect(res2.status).toBe(200);
    expect(seen[1]).toMatchObject({ sort: "m5_trending", buys24hMin: 100 });

    const res3 = await app.fetch(`${SCREENER_PATH}?preset=low_fdv_deep_liq`);
    expect(res3.status).toBe(200);
    expect(seen[2]).toMatchObject({
      sort: "reserve_in_usd_desc",
      fdvUsdMax: 25_000_000,
      reserveUsdMin: 100_000,
    });
  });
});
