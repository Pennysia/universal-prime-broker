/**
 * CoinGecko Trading Screener preset definitions (including execution-alpha quick presets)
 * and supported Solana DEX filter options.
 */
import type { PoolFilterState, PoolSortDir, PoolSortKey, ScreenerPresetId } from "./screener-types";

export interface ScreenerPresetMeta {
  readonly id: Exclude<ScreenerPresetId, "custom">;
  readonly label: string;
  readonly hint: string;
  readonly quickAlpha?: boolean;
  readonly recommendedSort?: { readonly sortKey: PoolSortKey; readonly sortDir: PoolSortDir };
  readonly defaults: PoolFilterState;
}

const BASE_DEFAULTS: Omit<PoolFilterState, "preset" | "sort"> = {
  dex: "",
  quote: "",
  liqMin: "",
  volMin: "",
  buys24hMin: "",
  fdvBand: "",
  ageMaxHours: "",
  goodGtScore: false,
  onCoingecko: false,
  hasSocial: false,
  page: 1,
};

export const SCREENER_PRESETS: readonly ScreenerPresetMeta[] = [
  {
    id: "quality_momentum",
    label: "Quality Momentum",
    hint: "GT Score ≥ 75 · $100K+ vol · $50K+ liq",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "quality_momentum",
      sort: "h24_volume_usd_desc",
      liqMin: "50000",
      volMin: "100000",
      goodGtScore: true,
    },
  },
  {
    id: "surge_1h",
    label: "1h Surge",
    hint: "High 1h volume acceleration · 200+ 24h buys · $100K+ vol",
    quickAlpha: true,
    recommendedSort: { sortKey: "flow1h", sortDir: "desc" },
    defaults: {
      ...BASE_DEFAULTS,
      preset: "surge_1h",
      sort: "h1_trending",
      liqMin: "25000",
      volMin: "100000",
      buys24hMin: "200",
    },
  },
  {
    id: "breakout_5m",
    label: "5m Breakout",
    hint: "Positive 5m momentum + active 1h buys · 100+ 24h buys",
    quickAlpha: true,
    recommendedSort: { sortKey: "change5m", sortDir: "desc" },
    defaults: {
      ...BASE_DEFAULTS,
      preset: "breakout_5m",
      sort: "m5_trending",
      liqMin: "25000",
      volMin: "50000",
      buys24hMin: "100",
    },
  },
  {
    id: "low_fdv_deep_liq",
    label: "Low-FDV Deep Liq",
    hint: "Low FDV / Liq multiple · FDV ≤ $25M · $100K+ liquidity",
    quickAlpha: true,
    recommendedSort: { sortKey: "fdvToLiq", sortDir: "asc" },
    defaults: {
      ...BASE_DEFAULTS,
      preset: "low_fdv_deep_liq",
      sort: "reserve_in_usd_desc",
      liqMin: "100000",
      volMin: "50000",
      fdvBand: "-25000000",
    },
  },
  {
    id: "trending_1h",
    label: "Trending (1h)",
    hint: "Live 1h trending · $50K+ vol · $25K+ liq",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "trending_1h",
      sort: "h1_trending",
      liqMin: "25000",
      volMin: "50000",
    },
  },
  {
    id: "fresh_launches",
    label: "Fresh Launches (<24h)",
    hint: "Pools created ≤ 24h · $25K+ vol",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "fresh_launches",
      sort: "pool_created_at_desc",
      liqMin: "10000",
      volMin: "25000",
      ageMaxHours: "24",
    },
  },
  {
    id: "high_activity",
    label: "High Activity Flow",
    hint: "Highest 24h transaction count",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "high_activity",
      sort: "h24_tx_count_desc",
      liqMin: "25000",
    },
  },
  {
    id: "deep_liquidity",
    label: "Deep Liquidity",
    hint: "Sorted by reserve · $250K+ pools",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "deep_liquidity",
      sort: "reserve_in_usd_desc",
      liqMin: "250000",
    },
  },
  {
    id: "top_gainers",
    label: "Top Gainers (24h)",
    hint: "Strongest 24h price expansion",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "top_gainers",
      sort: "h24_price_change_percentage_desc",
      liqMin: "25000",
      volMin: "50000",
    },
  },
  {
    id: "early_gems",
    label: "Early Gems",
    hint: "FDV $100K–$25M · GT Score ≥ 75",
    defaults: {
      ...BASE_DEFAULTS,
      preset: "early_gems",
      sort: "h24_volume_usd_desc",
      volMin: "50000",
      fdvBand: "100000-25000000",
      goodGtScore: true,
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
