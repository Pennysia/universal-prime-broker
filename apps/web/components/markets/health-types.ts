/**
 * Client-side wire types and display helpers for the 4-level Market Health Terminal
 * (`GET /api/v1/market/health?scope=global|solana|rwa&industry=<id>&submarket=<slug>`).
 */
import { DASH, MINUS } from "@upb/core/format";

export type MarketHealthScope = "global" | "solana" | "rwa";
export type HealthMapMetric = "marketCap" | "volume";
export type HealthMapPeriod = "1h" | "24h" | "7d";

export interface HealthBenchmark {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly tradeHref: string | null;
}

export interface HealthSectorRow {
  readonly id: string;
  readonly name: string;
  readonly industryId: string;
  readonly industryName: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly top3Logos: readonly string[];
}

export interface HealthIndustryGroup {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly submarkets: readonly HealthSectorRow[];
}

export interface HealthBreadth {
  readonly upCount: number;
  readonly downCount: number;
  readonly flatCount: number;
  readonly totalCount: number;
  readonly nearAthCount: number;
  readonly nearLowCount: number;
  readonly bigGainersCount: number;
  readonly bigLosersCount: number;
}

export interface HealthMapToken {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly athChangePct: number | null;
  readonly tradeHref: string | null;
  readonly hasPerp: boolean;
  readonly maxPerpLeverage?: number | null;
  readonly submarketId: string;
  readonly submarketName: string;
  readonly industryId: string;
}

export interface HealthMapGroup {
  readonly id: string;
  readonly name: string;
  readonly industryId: string;
  readonly change24hPct: number | null;
  readonly marketCapUsd: number;
  readonly volume24hUsd: number;
  readonly tokens: readonly HealthMapToken[];
}

export interface HealthWatchItem {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly tradeHref: string | null;
  readonly maxPerpLeverage?: number | null;
  readonly badges: readonly string[];
}

export interface HealthMoverRow {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly tradeHref: string | null;
  readonly maxPerpLeverage?: number | null;
}

export interface MarketHealthMacro {
  readonly totalMarketCapUsd: number | null;
  readonly totalVolume24hUsd: number | null;
  readonly marketCapChange24hPct: number | null;
  readonly btcDominancePct: number | null;
  readonly ethDominancePct: number | null;
  readonly solDominancePct: number | null;
  readonly activeCryptocurrencies: number | null;
  readonly defiMarketCapUsd: number | null;
  readonly defiDominancePct: number | null;
}

export interface MarketHealthWire {
  readonly scope: MarketHealthScope;
  readonly industry: string | null;
  readonly submarket: string | null;
  readonly submarketName: string | null;
  readonly observedAt: number;
  readonly source: "coingecko" | null;
  readonly macro: MarketHealthMacro;
  readonly benchmarks: readonly HealthBenchmark[];
  readonly industries: readonly HealthIndustryGroup[];
  readonly sectors: readonly HealthSectorRow[];
  readonly breadth: HealthBreadth;
  readonly mapGroups: readonly HealthMapGroup[];
  readonly watchlist: readonly HealthWatchItem[];
  readonly gainers: readonly HealthMoverRow[];
  readonly losers: readonly HealthMoverRow[];
  readonly mostActive: readonly HealthMoverRow[];
}

export const HEALTH_SCOPES: readonly {
  readonly id: MarketHealthScope;
  readonly label: string;
}[] = [
  { id: "solana", label: "Solana" },
  { id: "global", label: "All Crypto" },
  { id: "rwa", label: "RWA" },
];

/** Display label for the active Market Health scope. */
export function scopeLabel(scope: MarketHealthScope): string {
  return HEALTH_SCOPES.find((s) => s.id === scope)?.label ?? "Solana";
}

const SHORT_SECTOR_LABELS: Readonly<Record<string, string>> = {
  "smart-contract-platform": "Smart L1",
  "layer-1": "Layer 1",
  "solana-token": "Token",
  "solana-wrapped": "Wrapped",
  "solana-lst": "LST",
  "solana-fund": "Fund",
  "solana-commodity": "Commodity",
  stablecoins: "Stablecoin",
  "real-world-assets-rwa": "RWA",
  "decentralized-finance-defi": "DeFi",
  "decentralized-exchange": "DEX",
  "liquid-staking-tokens": "LST",
  perpetuals: "Perps",
  "meme-token": "Meme",
  "solana-meme-coins": "Meme",
  "artificial-intelligence": "AI",
  depin: "DePIN",
  "tokenized-stock": "Stock",
  gaming: "Gaming",
  metaverse: "Metaverse",
  "solana-ecosystem": "Solana Eco",
};

/** Maps verbose CoinGecko category names to concise, unambiguous sidebar labels. */
export function shortSectorLabel(id: string, fullName: string): string {
  const mapped = SHORT_SECTOR_LABELS[id];
  if (mapped !== undefined) return mapped;
  return fullName.replace(/\s*\([^)]*\)\s*$/, "").trim() || fullName;
}

/** Robust diverging-bar scale domain that resists single-sector outliers (e.g. +75%). */
export function sectorBarScaleMax(changes: readonly (number | null)[]): number {
  const mags: number[] = [];
  for (const val of changes) {
    if (val !== null && Number.isFinite(val)) mags.push(Math.abs(val));
  }
  if (mags.length === 0) return 3;
  mags.sort((a, b) => a - b);
  const idx = mags.length >= 4 ? Math.floor((mags.length - 1) * 0.85) : mags.length - 1;
  const p85 = mags[idx] ?? 3;
  return Math.max(2.5, Math.min(p85, 10));
}

export function formatSignedPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  const abs = Math.abs(value);
  const fixed = abs >= 100 ? abs.toFixed(1) : abs.toFixed(2);
  if (value > 0) return `+${fixed}%`;
  if (value < 0) return `${MINUS}${fixed}%`;
  return "0.00%";
}

/** Formats usable perp max leverage as plain compact text (e.g. `20x`), failing closed to `null`. */
export function formatMaxLeverage(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 2) return null;
  return `${Math.floor(value)}x`;
}

export function pctTone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return "flat";
  }
  return value > 0 ? "up" : "down";
}

export function tokenChangeForPeriod(
  token: HealthMapToken,
  period: HealthMapPeriod,
): number | null {
  if (period === "1h") return token.change1hPct;
  if (period === "7d") return token.change7dPct;
  return token.change24hPct;
}

export function buildHealthUrl(params: {
  readonly scope: MarketHealthScope;
  readonly industry: string | null;
  readonly submarket: string | null;
}): string {
  const qs = new URLSearchParams({ scope: params.scope });
  if (params.industry !== null && params.industry.trim() !== "") {
    qs.set("industry", params.industry);
  }
  if (params.submarket !== null && params.submarket.trim() !== "") {
    qs.set("submarket", params.submarket);
  }
  return `/api/v1/market/health?${qs.toString()}`;
}

export function resolveSubmarketFilter(
  currentSubmarket: string | null,
  nextSubmarketId: string | null,
  sectors: readonly HealthSectorRow[],
): { readonly industry: string | null; readonly submarket: string | null } {
  if (nextSubmarketId === null || currentSubmarket === nextSubmarketId) {
    return { industry: null, submarket: null };
  }
  const matched = sectors.find((s) => s.id === nextSubmarketId);
  return { industry: matched?.industryId ?? null, submarket: nextSubmarketId };
}

export function isHealthWire(value: unknown): value is MarketHealthWire {
  return (
    typeof value === "object" &&
    value !== null &&
    "scope" in value &&
    "sectors" in value &&
    "breadth" in value &&
    "mapGroups" in value &&
    Array.isArray((value as { mapGroups?: unknown }).mapGroups)
  );
}
