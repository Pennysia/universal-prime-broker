/**
 * Shared wire types, query builders, and pool summary helpers for `/screener`.
 */
import type { AssetProfile, ScreenerEvaluation } from "@upb/core/screener-score";

export type ScreenerMode = "pools" | "coins" | "log" | "tokens";

export type ScreenerPresetId =
  | "quality_momentum"
  | "surge_1h"
  | "breakout_5m"
  | "low_fdv_deep_liq"
  | "trending_1h"
  | "fresh_launches"
  | "high_activity"
  | "deep_liquidity"
  | "top_gainers"
  | "early_gems"
  | "custom";

export type PoolSortKey =
  | "default"
  | "score"
  | "price"
  | "change5m"
  | "change24h"
  | "flow1h"
  | "vol24h"
  | "liq"
  | "fdvToLiq"
  | "turnover"
  | "age"
  | "buyFlow";

export type PoolSortDir = "desc" | "asc";

export interface ScreenerSignalWire {
  readonly code: string;
  readonly label: string;
  readonly tone: "positive" | "warn" | "negative" | "neutral";
}

export interface ScreenedPoolWire {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change5mPct: number | null;
  readonly change1hPct: number | null;
  readonly change6hPct: number | null;
  readonly change24hPct: number | null;
  readonly volume1hUsd?: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly buys1h?: number | null;
  readonly sells1h?: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly buyers24h: number | null;
  readonly sellers24h: number | null;
  readonly poolCreatedAt: string | null;
  readonly baseTokenMint: string | null;
  readonly quoteTokenMint: string | null;
  readonly reviewedSymbol: string | null;
  readonly assetProfile?: AssetProfile;
  readonly buyPressurePct: number | null;
  readonly turnoverRatio: number | null;
  readonly volAcceleration1h?: number | null;
  readonly buyerSellerRatio?: number | null;
  readonly fdvToReserve?: number | null;
  readonly ageHours: number | null;
  readonly signals: readonly ScreenerSignalWire[];
  readonly evaluation?: ScreenerEvaluation;
}

export interface ScreenerApiResponse {
  readonly preset: ScreenerPresetId;
  readonly pools: readonly ScreenedPoolWire[];
  readonly observedAt: number;
  readonly reason: string | null;
  readonly fallback?: "network_pools" | null;
}

export interface PoolFilterState {
  readonly preset: ScreenerPresetId;
  readonly sort: string;
  readonly dex: string;
  readonly quote: string;
  readonly liqMin: string;
  readonly volMin: string;
  readonly buys24hMin: string;
  readonly fdvBand: string;
  readonly ageMaxHours: string;
  readonly goodGtScore: boolean;
  readonly onCoingecko: boolean;
  readonly hasSocial: boolean;
  readonly page: number;
}

export function buildScreenerApiUrl(f: PoolFilterState): string {
  const qs = new URLSearchParams();
  qs.set("preset", f.preset);
  if (f.sort) qs.set("sort", f.sort);
  if (f.dex) qs.set("dexes", f.dex);
  if (f.quote) qs.set("quote", f.quote);
  if (f.liqMin) qs.set("liqMin", f.liqMin);
  if (f.volMin) qs.set("volMin", f.volMin);
  if (f.buys24hMin) qs.set("buys24hMin", f.buys24hMin);
  if (f.ageMaxHours) qs.set("ageMaxHours", f.ageMaxHours);
  if (f.fdvBand) {
    const [minStr, maxStr] = f.fdvBand.split("-");
    if (minStr) qs.set("fdvMin", minStr);
    if (maxStr) qs.set("fdvMax", maxStr);
  }
  qs.set("goodGtScore", f.goodGtScore ? "true" : "false");
  qs.set("onCoingecko", f.onCoingecko ? "true" : "false");
  qs.set("hasSocial", f.hasSocial ? "true" : "false");
  if (f.page > 1 && f.page <= 5) qs.set("page", String(f.page));
  return `/api/v1/market/screener?${qs.toString()}`;
}

export interface PoolScreenerSummary {
  readonly count: number;
  readonly totalVolume24hUsd: number | null;
  readonly totalReserveUsd: number | null;
  readonly avgBuyPressurePct: number | null;
  readonly signalCount: number;
}

export function summarizeScreenedPools(pools: readonly ScreenedPoolWire[]): PoolScreenerSummary {
  let volSum = 0;
  let volSeen = 0;
  let resSum = 0;
  let resSeen = 0;
  let bpSum = 0;
  let bpSeen = 0;
  let signalCount = 0;
  for (const p of pools) {
    if (p.volume24hUsd !== null) {
      volSum += p.volume24hUsd;
      volSeen += 1;
    }
    if (p.reserveUsd !== null) {
      resSum += p.reserveUsd;
      resSeen += 1;
    }
    if (p.buyPressurePct !== null) {
      bpSum += p.buyPressurePct;
      bpSeen += 1;
    }
    signalCount += p.signals.length;
  }
  return {
    count: pools.length,
    totalVolume24hUsd: volSeen > 0 ? volSum : null,
    totalReserveUsd: resSeen > 0 ? resSum : null,
    avgBuyPressurePct: bpSeen > 0 ? Math.round((bpSum / bpSeen) * 10) / 10 : null,
    signalCount,
  };
}
