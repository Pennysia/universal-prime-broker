/**
 * Wire response types, path constants, and pure mappers for CoinGecko Discovery routes.
 */
import type {
  CoinsMegafilterOrder,
  MegafilterCoin,
} from "@upb/coingecko/endpoints/coins-megafilter";
import type {
  OnchainCategory,
  OnchainCategoryPool,
} from "@upb/coingecko/endpoints/onchain-categories";
import type { SolanaPoolSearchItem } from "@upb/coingecko/endpoints/pool-search";
import type { ScreenedSolanaPool } from "@upb/coingecko/endpoints/pools-screener";
import type {
  SolanaTokenListData,
  SolanaTokenListEntry,
} from "@upb/coingecko/endpoints/token-list";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { Mint, TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { SwrCacheFactory } from "../../module";
import { type EnrichedScreenedPool, enrichScreenedPool } from "./screener-enrich";

export const VERIFIED_MINTS_PATH = "/api/v1/market/verified-mints";
export const POOL_SEARCH_PATH = "/api/v1/market/pool-search";
export const COINS_SCREENER_PATH = "/api/v1/market/coins-screener";
export const ONCHAIN_CATEGORIES_PATH = "/api/v1/market/onchain-categories";

export interface VerifiedMintsRouteResponse {
  readonly mints: readonly Mint[];
  readonly tokens: readonly SolanaTokenListEntry[];
  readonly totalCount: number;
  readonly timestamp: UnixMs | null;
  readonly observedAt: UnixMs;
  readonly reason: string | null;
}

export interface PoolSearchResultRow extends SolanaPoolSearchItem {
  readonly reviewedSymbol: string | null;
}

export interface PoolSearchRouteResponse {
  readonly query: string;
  readonly pools: readonly PoolSearchResultRow[];
  readonly observedAt: UnixMs;
  readonly reason: string | null;
}

export interface CoinsScreenerRouteResponse {
  readonly coins: readonly MegafilterCoin[];
  readonly order: CoinsMegafilterOrder;
  readonly page: number;
  readonly tierRequired: "analyst" | null;
  readonly observedAt: UnixMs;
  readonly reason: string | null;
}

export interface EnrichedCategoryPool extends EnrichedScreenedPool {
  readonly network: string | null;
}

export interface OnchainCategoriesRouteResponse {
  readonly categoryId: string | null;
  readonly categories: readonly OnchainCategory[];
  readonly pools: readonly EnrichedCategoryPool[];
  readonly tierRequired: "analyst" | null;
  readonly observedAt: UnixMs;
  readonly reason: string | null;
}

export interface DiscoveryRoutesDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      | "solanaTokenList"
      | "solanaSearchPools"
      | "coinsMegafilter"
      | "onchainCategories"
      | "onchainCategoryPools"
    >
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export interface VerifiedMintsFilter {
  readonly q?: string;
  readonly mints?: readonly Mint[];
  readonly limit: number;
}

export function filterVerifiedTokens(
  data: SolanaTokenListData,
  filter: VerifiedMintsFilter,
): VerifiedMintsRouteResponse {
  let matched: readonly SolanaTokenListEntry[] = data.tokens;
  if (filter.mints !== undefined) {
    const out: SolanaTokenListEntry[] = [];
    for (const addr of filter.mints) {
      const hit = data.byMint.get(addr);
      if (hit !== undefined) out.push(hit);
    }
    matched = out;
  } else if (filter.q !== undefined) {
    const needle = filter.q.toLowerCase();
    matched = data.tokens.filter(
      (t) =>
        t.symbol.toLowerCase().includes(needle) ||
        t.name.toLowerCase().includes(needle) ||
        t.address.toLowerCase().startsWith(needle),
    );
  }
  return {
    mints: matched.map((t) => t.address),
    tokens: matched.slice(0, filter.limit),
    totalCount: matched.length,
    timestamp: data.timestamp,
    observedAt: data.observedAt,
    reason: null,
  };
}

/** Converts an OnchainCategoryPool into an EnrichedCategoryPool with missing fields as null. */
export function enrichCategoryPool(
  pool: OnchainCategoryPool,
  reviewedByMint: ReadonlyMap<string, Pick<TokenInfo, "symbol" | "coingeckoId">>,
  nowMs: UnixMs,
): EnrichedCategoryPool {
  const screened: ScreenedSolanaPool = {
    poolAddress: pool.poolAddress,
    name: pool.name,
    dex: pool.dex,
    priceUsd: pool.priceUsd,
    change5mPct: pool.change5mPct ?? null,
    change1hPct: pool.change1hPct ?? null,
    change6hPct: pool.change6hPct ?? null,
    change24hPct: pool.change24hPct,
    volume24hUsd: pool.volume24hUsd,
    reserveUsd: pool.reserveUsd,
    fdvUsd: pool.fdvUsd,
    marketCapUsd: pool.marketCapUsd ?? null,
    buys24h: pool.buys24h,
    sells24h: pool.sells24h,
    buyers24h: pool.buyers24h ?? null,
    sellers24h: pool.sellers24h ?? null,
    poolCreatedAt: pool.poolCreatedAt ?? null,
    baseTokenMint: pool.baseTokenMint,
    quoteTokenMint: pool.quoteTokenMint ?? null,
  };
  return { ...enrichScreenedPool(screened, reviewedByMint, nowMs), network: pool.network };
}
