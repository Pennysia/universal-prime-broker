/**
 * Shared types, CoinGecko Trading Screener recipe presets, query builders,
 * and pool summary helpers for `/screener`.
 */
import type { AssetProfile, ScreenerEvaluation } from "@upb/core/screener-score";

export type ScreenerMode = "pools" | "log" | "tokens";

export type ScreenerPresetId =
  | "quality_momentum"
  | "trending_1h"
  | "fresh_launches"
  | "high_activity"
  | "deep_liquidity"
  | "top_gainers"
  | "early_gems"
  | "custom";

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
  readonly ageHours: number | null;
  readonly signals: readonly ScreenerSignalWire[];
  readonly evaluation?: ScreenerEvaluation;
}

export interface ScreenerApiResponse {
  readonly preset: ScreenerPresetId;
  readonly pools: readonly ScreenedPoolWire[];
  readonly observedAt: number;
  readonly reason: string | null;
}

export interface PoolFilterState {
  readonly preset: ScreenerPresetId;
  readonly sort: string;
  readonly dex: string;
  readonly quote: string;
  readonly liqMin: string;
  readonly volMin: string;
  readonly fdvBand: string;
  readonly ageMaxHours: string;
  readonly goodGtScore: boolean;
  readonly onCoingecko: boolean;
  readonly hasSocial: boolean;
  readonly page: number;
}

export interface ScreenerPresetMeta {
  readonly id: Exclude<ScreenerPresetId, "custom">;
  readonly label: string;
  readonly hint: string;
  readonly defaults: PoolFilterState;
}

export const SCREENER_PRESETS: readonly ScreenerPresetMeta[] = [
  {
    id: "quality_momentum",
    label: "Quality Momentum",
    hint: "GT Score ≥ 75 · $100K+ vol · $50K+ liq",
    defaults: {
      preset: "quality_momentum",
      sort: "h24_volume_usd_desc",
      dex: "",
      quote: "",
      liqMin: "50000",
      volMin: "100000",
      fdvBand: "",
      ageMaxHours: "",
      goodGtScore: true,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "trending_1h",
    label: "Trending (1h)",
    hint: "Live 1h trending · $50K+ vol · $25K+ liq",
    defaults: {
      preset: "trending_1h",
      sort: "h1_trending",
      dex: "",
      quote: "",
      liqMin: "25000",
      volMin: "50000",
      fdvBand: "",
      ageMaxHours: "",
      goodGtScore: false,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "fresh_launches",
    label: "Fresh Launches (<24h)",
    hint: "Pools created ≤ 24h · $25K+ vol",
    defaults: {
      preset: "fresh_launches",
      sort: "pool_created_at_desc",
      dex: "",
      quote: "",
      liqMin: "10000",
      volMin: "25000",
      fdvBand: "",
      ageMaxHours: "24",
      goodGtScore: false,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "high_activity",
    label: "High Activity Flow",
    hint: "Highest 24h transaction count",
    defaults: {
      preset: "high_activity",
      sort: "h24_tx_count_desc",
      dex: "",
      quote: "",
      liqMin: "25000",
      volMin: "",
      fdvBand: "",
      ageMaxHours: "",
      goodGtScore: false,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "deep_liquidity",
    label: "Deep Liquidity",
    hint: "Sorted by reserve · $250K+ pools",
    defaults: {
      preset: "deep_liquidity",
      sort: "reserve_in_usd_desc",
      dex: "",
      quote: "",
      liqMin: "250000",
      volMin: "",
      fdvBand: "",
      ageMaxHours: "",
      goodGtScore: false,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "top_gainers",
    label: "Top Gainers (24h)",
    hint: "Strongest 24h price expansion",
    defaults: {
      preset: "top_gainers",
      sort: "h24_price_change_percentage_desc",
      dex: "",
      quote: "",
      liqMin: "25000",
      volMin: "50000",
      fdvBand: "",
      ageMaxHours: "",
      goodGtScore: false,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
  {
    id: "early_gems",
    label: "Early Gems",
    hint: "FDV $100K–$25M · GT Score ≥ 75",
    defaults: {
      preset: "early_gems",
      sort: "h24_volume_usd_desc",
      dex: "",
      quote: "",
      liqMin: "",
      volMin: "50000",
      fdvBand: "100000-25000000",
      ageMaxHours: "",
      goodGtScore: true,
      onCoingecko: false,
      hasSocial: false,
      page: 1,
    },
  },
];

export const DEX_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: "", label: "All Solana DEXes" },
  { value: "raydium", label: "Raydium" },
  { value: "raydium-clmm", label: "Raydium CLMM" },
  { value: "raydium-launchlab", label: "Raydium LaunchLab" },
  { value: "orca", label: "Orca" },
  { value: "meteora", label: "Meteora" },
  { value: "meteora-damm-v2", label: "Meteora DAMM v2" },
  { value: "meteora-dbc", label: "Meteora DBC" },
  { value: "pumpswap", label: "PumpSwap" },
  { value: "pump-fun", label: "Pump.fun" },
  { value: "pancakeswap-v3-solana", label: "PancakeSwap v3" },
  { value: "manifest", label: "Manifest" },
  { value: "saros-dlmm", label: "Saros DLMM" },
];

export function buildScreenerApiUrl(f: PoolFilterState): string {
  const qs = new URLSearchParams();
  qs.set("preset", f.preset);
  if (f.sort) qs.set("sort", f.sort);
  if (f.dex) qs.set("dexes", f.dex);
  if (f.quote) qs.set("quote", f.quote);
  if (f.liqMin) qs.set("liqMin", f.liqMin);
  if (f.volMin) qs.set("volMin", f.volMin);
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
