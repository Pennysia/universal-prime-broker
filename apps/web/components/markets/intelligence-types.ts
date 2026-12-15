/**
 * Client-side wire types and pure formatters for `/markets`:
 * - `GET /api/v1/market/intelligence`
 * - `GET /api/v1/tokens/universe?limit=250`
 */
import { DASH } from "@upb/core/format";

export interface GlobalMarketWire {
  readonly totalMarketCapUsd: number | null;
  readonly totalVolume24hUsd: number | null;
  readonly marketCapChange24hPct: number | null;
  readonly btcDominancePct: number | null;
  readonly ethDominancePct: number | null;
  readonly solDominancePct: number | null;
  readonly activeCryptocurrencies: number | null;
  readonly marketsCount: number | null;
  readonly observedAt: number;
}

export interface DefiMarketWire {
  readonly defiMarketCapUsd: number | null;
  readonly tradingVolume24hUsd: number | null;
  readonly defiDominancePct: number | null;
  readonly topCoinName: string | null;
  readonly observedAt: number;
}

export interface EnrichedMoverWire {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly marketCapRank: number | null;
  readonly solanaMint: string | null;
  readonly reviewedSymbol: string | null;
}

export interface EnrichedTrendingCoinWire {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly marketCapRank: number | null;
  readonly solanaMint: string | null;
  readonly reviewedSymbol: string | null;
}

export interface TrendingCategoryWire {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
}

export interface TrendingPoolWire {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly baseTokenMint: string | null;
}

export interface SectorWire {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly top3Logos: readonly string[];
}

export interface NewsArticleWire {
  readonly title: string;
  readonly url: string;
  readonly imageUrl?: string | null;
  readonly sourceName: string | null;
  readonly author: string | null;
  readonly postedAt: number | null;
  readonly relatedCoinIds: readonly string[];
}

export interface MarketIntelligenceWire {
  readonly global: GlobalMarketWire | null;
  readonly defi: DefiMarketWire | null;
  readonly solSentiment: { readonly upPct: number | null; readonly downPct: number | null } | null;
  readonly gainers: readonly EnrichedMoverWire[];
  readonly losers: readonly EnrichedMoverWire[];
  readonly trending: {
    readonly coins: readonly EnrichedTrendingCoinWire[];
    readonly categories: readonly TrendingCategoryWire[];
  } | null;
  readonly trendingPools: readonly TrendingPoolWire[];
  readonly sectors: readonly SectorWire[];
  readonly news: readonly NewsArticleWire[];
  readonly articles?: readonly NewsArticleWire[];
  readonly observedAt: number;
  readonly source: "coingecko" | null;
}

export interface UniverseTokenWire {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly tier: "reviewed" | "ecosystem";
  readonly verified?: boolean;
  readonly decimals: number | null;
  readonly program: "spl-token" | "token-2022" | null;
  readonly coingeckoId: string | null;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly marketCapRank: number | null;
  readonly volume24hUsd: number | null;
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly sparkline7d: readonly number[] | null;
  readonly hasPerp: boolean;
  readonly perpVenues: readonly string[];
  readonly maxPerpLeverage?: number | null;
}

export interface TokenUniverseWire {
  readonly totalCount: number;
  readonly reviewedCount: number;
  readonly ecosystemCount: number;
  readonly tokens: readonly UniverseTokenWire[];
  readonly observedAt: number;
  readonly source: "coingecko" | "catalog";
}

export function formatDominancePct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return DASH;
  return `${pct.toFixed(1)}%`;
}

export function formatRelativeAge(postedAt: number | null, nowMs: number): string {
  if (postedAt === null || !Number.isFinite(postedAt)) return DASH;
  const diffMin = Math.max(0, Math.round((nowMs - postedAt) / 60_000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function safeHttpsHref(url: string): string | null {
  return url.startsWith("https://") ? url : null;
}

/** Validates CSP-allowed CoinGecko article cover image URLs. */
export function safeNewsImageUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (
    trimmed.startsWith("https://assets.coingecko.com/") ||
    trimmed.startsWith("https://coin-images.coingecko.com/")
  ) {
    return trimmed;
  }
  return null;
}

export function moverTokenHref(item: {
  readonly reviewedSymbol: string | null;
  readonly solanaMint: string | null;
}): string | null {
  if (item.reviewedSymbol !== null) return `/t/${encodeURIComponent(item.reviewedSymbol)}`;
  if (item.solanaMint !== null) return `/t/${encodeURIComponent(item.solanaMint)}`;
  return null;
}

export function universeTokenHref(token: UniverseTokenWire): string {
  return `/t/${encodeURIComponent(token.tier === "reviewed" ? token.symbol : token.mint)}`;
}
