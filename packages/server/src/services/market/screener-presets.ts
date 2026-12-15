/**
 * Screener preset definitions and canonical cache keys for `/api/v1/market/screener`.
 */
import type { SolanaPoolScreenerQuery } from "@upb/coingecko/endpoints/pools-screener";

export const SCREENER_PRESET_IDS = [
  "quality_momentum",
  "trending_1h",
  "surge_1h",
  "breakout_5m",
  "low_fdv_deep_liq",
  "fresh_launches",
  "high_activity",
  "deep_liquidity",
  "top_gainers",
  "early_gems",
  "custom",
] as const;
export type ScreenerPresetId = (typeof SCREENER_PRESET_IDS)[number];

export const PRESET_QUERIES: Readonly<Record<ScreenerPresetId, SolanaPoolScreenerQuery>> = {
  quality_momentum: {
    sort: "h24_volume_usd_desc",
    volume24hUsdMin: 100_000,
    reserveUsdMin: 50_000,
    checks: ["good_gt_score"],
  },
  trending_1h: {
    sort: "h1_trending",
    volume24hUsdMin: 50_000,
    reserveUsdMin: 25_000,
  },
  surge_1h: {
    sort: "h1_trending",
    buys24hMin: 200,
    volume24hUsdMin: 100_000,
    reserveUsdMin: 25_000,
  },
  breakout_5m: {
    sort: "m5_trending",
    buys24hMin: 100,
    volume24hUsdMin: 50_000,
    reserveUsdMin: 25_000,
  },
  low_fdv_deep_liq: {
    sort: "reserve_in_usd_desc",
    fdvUsdMax: 25_000_000,
    reserveUsdMin: 100_000,
    volume24hUsdMin: 50_000,
  },
  fresh_launches: {
    sort: "pool_created_at_desc",
    poolCreatedHourMax: 24,
    volume24hUsdMin: 25_000,
    reserveUsdMin: 10_000,
  },
  high_activity: {
    sort: "h24_tx_count_desc",
    reserveUsdMin: 25_000,
  },
  deep_liquidity: {
    sort: "reserve_in_usd_desc",
    reserveUsdMin: 250_000,
  },
  top_gainers: {
    sort: "h24_price_change_percentage_desc",
    volume24hUsdMin: 50_000,
    reserveUsdMin: 25_000,
  },
  early_gems: {
    sort: "h24_volume_usd_desc",
    fdvUsdMin: 100_000,
    fdvUsdMax: 25_000_000,
    volume24hUsdMin: 50_000,
    checks: ["good_gt_score"],
  },
  custom: { sort: "h24_volume_usd_desc" },
};

export function screenerQueryCacheKey(parsed: {
  readonly preset: ScreenerPresetId;
  readonly query: SolanaPoolScreenerQuery;
}): string {
  const q = parsed.query;
  return JSON.stringify({
    preset: parsed.preset,
    sort: q.sort ?? null,
    dexes: q.dexes ? [...q.dexes].sort() : null,
    quotes: q.quoteTokenAddresses ? [...q.quoteTokenAddresses].sort() : null,
    fdvUsdMin: q.fdvUsdMin ?? null,
    fdvUsdMax: q.fdvUsdMax ?? null,
    reserveUsdMin: q.reserveUsdMin ?? null,
    reserveUsdMax: q.reserveUsdMax ?? null,
    volume24hUsdMin: q.volume24hUsdMin ?? null,
    poolCreatedHourMax: q.poolCreatedHourMax ?? null,
    txCount24hMin: q.txCount24hMin ?? null,
    buys24hMin: q.buys24hMin ?? null,
    checks: q.checks ? [...q.checks].sort() : null,
    page: q.page ?? 1,
  });
}
