/**
 * Wire types, filter options, and API URL builders for CoinGecko Coins Megafilter
 * and Onchain Category theme pills in `/screener`.
 */
import type { ScreenedPoolWire } from "./screener-types";

export interface MegafilterCoinWire {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly marketCapRank: number | null;
  readonly fdvUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly athUsd: number | null;
  readonly athChangePct: number | null;
  readonly lastUpdated: number | null;
}

export interface CoinsScreenerApiResponse {
  readonly coins: readonly MegafilterCoinWire[];
  readonly order: string;
  readonly page: number;
  readonly tierRequired: "analyst" | null;
  readonly observedAt: number;
  readonly reason: string | null;
}

export interface OnchainCategoryWire {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly txCount24h: number | null;
  readonly volumeChange1hPct: number | null;
  readonly volumeChange24hPct: number | null;
}

export interface OnchainCategoriesApiResponse {
  readonly categoryId: string | null;
  readonly categories: readonly OnchainCategoryWire[];
  readonly pools: readonly ScreenedPoolWire[];
  readonly tierRequired: "analyst" | null;
  readonly observedAt: number;
  readonly reason: string | null;
}

export interface CoinsFilterState {
  readonly category: string;
  readonly mcapMin: string;
  readonly mcapMax: string;
  readonly fdvMin: string;
  readonly volMin: string;
  readonly change24hMin: string;
  readonly order: string;
  readonly page: number;
}

export const DEFAULT_COINS_FILTERS: CoinsFilterState = {
  category: "",
  mcapMin: "",
  mcapMax: "",
  fdvMin: "",
  volMin: "1000000",
  change24hMin: "",
  order: "market_cap_desc",
  page: 1,
};

export const COINS_CATEGORY_OPTIONS: readonly { readonly value: string; readonly label: string }[] =
  [
    { value: "", label: "All categories" },
    { value: "solana-ecosystem", label: "Solana Ecosystem" },
    { value: "decentralized-finance-defi", label: "DeFi" },
    { value: "layer-1", label: "Layer 1" },
    { value: "meme-token", label: "Memes" },
    { value: "artificial-intelligence", label: "AI" },
    { value: "real-world-assets-rwa", label: "RWA" },
    { value: "liquid-staking-tokens", label: "Liquid Staking" },
    { value: "depin", label: "DePIN" },
    { value: "gaming", label: "Gaming" },
    { value: "stablecoins", label: "Stablecoins" },
  ];

export const COINS_ORDER_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: "market_cap_desc", label: "Market Cap (High → Low)" },
  { value: "market_cap_asc", label: "Market Cap (Low → High)" },
  { value: "volume_desc", label: "24h Volume (High → Low)" },
  { value: "price_change_percentage_24h_desc", label: "24h Change (High → Low)" },
  { value: "price_change_percentage_24h_asc", label: "24h Change (Low → High)" },
  { value: "fdv_desc", label: "FDV (High → Low)" },
  { value: "fdv_asc", label: "FDV (Low → High)" },
];

export function buildCoinsScreenerApiUrl(f: CoinsFilterState): string {
  const qs = new URLSearchParams();
  if (f.category) qs.set("category", f.category);
  if (f.mcapMin) qs.set("mcapMin", f.mcapMin);
  if (f.mcapMax) qs.set("mcapMax", f.mcapMax);
  if (f.fdvMin) qs.set("fdvMin", f.fdvMin);
  if (f.volMin) qs.set("volMin", f.volMin);
  if (f.change24hMin) qs.set("change24hMin", f.change24hMin);
  if (f.order) qs.set("order", f.order);
  if (f.page > 1 && f.page <= 10) qs.set("page", String(f.page));
  return `/api/v1/market/coins-screener?${qs.toString()}`;
}
