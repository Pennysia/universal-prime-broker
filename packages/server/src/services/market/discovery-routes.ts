/**
 * CoinGecko Discovery & Fundamental Screener routes (`access: "public"`):
 * - `GET /api/v1/market/verified-mints` — memory-cached Solana verified mints (Demo+, <= 6h)
 * - `GET /api/v1/market/pool-search?q=...` — unlisted Solana mint/pool lookup (Demo+, min 2 chars)
 * - `GET /api/v1/market/coins-screener` — multi-criteria CoinGecko Coins Megafilter (Analyst+)
 * - `GET /api/v1/market/onchain-categories[?categoryId=...]` — onchain theme pills & pools (Analyst+)
 * Memory-only SWR caches (never touches disk); fails closed on errors or plan_error.
 */
import type { SolanaTokenListData } from "@upb/coingecko/endpoints/token-list";
import type { CgResult } from "@upb/coingecko/types";
import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import {
  coinsScreenerCacheKey,
  coinsScreenerQuerySchema,
  onchainCategoriesQuerySchema,
  type ParsedCoinsScreenerQuery,
  type ParsedOnchainCategoriesQuery,
  type ParsedPoolSearchQuery,
  type ParsedVerifiedMintsQuery,
  poolSearchQuerySchema,
  verifiedMintsQuerySchema,
} from "./discovery-schemas";
import {
  COINS_SCREENER_PATH,
  type CoinsScreenerRouteResponse,
  type DiscoveryRoutesDeps,
  enrichCategoryPool,
  filterVerifiedTokens,
  ONCHAIN_CATEGORIES_PATH,
  type OnchainCategoriesRouteResponse,
  POOL_SEARCH_PATH,
  type PoolSearchResultRow,
  type PoolSearchRouteResponse,
  VERIFIED_MINTS_PATH,
  type VerifiedMintsRouteResponse,
} from "./discovery-types";

const LIMIT = { perClient: { perMinute: 60, burst: 20 } } as const;

function errReason(err: unknown): string {
  return err instanceof Error && err.message.length > 0 ? err.message : "unreachable";
}

async function unwrapCg<T>(call: () => Promise<CgResult<T>>): Promise<T> {
  const res = await call().catch(
    (): CgResult<T> => ({ ok: false, reason: "unreachable", retryAt: null }),
  );
  if (!res.ok) throw new Error(res.reason);
  return res.value;
}

export function createDiscoveryRoutes(deps: DiscoveryRoutesDeps): readonly AnyRoute[] {
  const reviewedByMint = new Map<string, TokenInfo>(
    (deps.tokens ?? REVIEWED_TOKENS).map((t) => [t.mint, t]),
  );

  // Strictly memory-only SWR caches (<= 6h for token list; never persisted to disk).
  const verifiedCache = deps.cache.create<SolanaTokenListData>("market.discovery.verified", {
    freshMs: 30 * 60_000,
    staleMs: 6 * 60 * 60_000,
    maxEntries: 2,
  });
  const poolSearchCache = deps.cache.create<PoolSearchRouteResponse>(
    "market.discovery.pool_search",
    {
      freshMs: 60_000,
      staleMs: 120_000,
      maxEntries: 64,
    },
  );
  const coinsCache = deps.cache.create<CoinsScreenerRouteResponse>("market.discovery.coins", {
    freshMs: 120_000,
    staleMs: 300_000,
    maxEntries: 64,
  });
  const catCache = deps.cache.create<OnchainCategoriesRouteResponse>(
    "market.discovery.categories",
    {
      freshMs: 300_000,
      staleMs: 600_000,
      maxEntries: 64,
    },
  );

  const verifiedMintsRoute: Route<
    ParsedVerifiedMintsQuery,
    unknown,
    VerifiedMintsRouteResponse | Response
  > = {
    method: "GET",
    path: VERIFIED_MINTS_PATH,
    access: "public",
    limit: LIMIT,
    query: verifiedMintsQuerySchema,
    cache: { maxAgeS: 300, swrS: 1800 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const loader = deps.coingecko.solanaTokenList;
      const fail = (reason: string) =>
        json(
          {
            mints: [],
            tokens: [],
            totalCount: 0,
            timestamp: null,
            observedAt: deps.clock.now(),
            reason,
          },
          200,
          "no-store",
        );
      if (loader === undefined) return fail("unavailable");
      try {
        const data = await verifiedCache.get("solana", () => unwrapCg(() => loader("interactive")));
        return filterVerifiedTokens(data, ctx.query);
      } catch (err) {
        return fail(errReason(err));
      }
    },
  };

  const poolSearchRoute: Route<ParsedPoolSearchQuery, unknown, PoolSearchRouteResponse | Response> =
    {
      method: "GET",
      path: POOL_SEARCH_PATH,
      access: "public",
      limit: LIMIT,
      query: poolSearchQuerySchema,
      cache: { maxAgeS: 60, swrS: 120 },
      deadlineMs: 8_000,
      async handler(ctx) {
        const loader = deps.coingecko.solanaSearchPools;
        const fail = (reason: string) =>
          json(
            { query: ctx.query.q, pools: [], observedAt: deps.clock.now(), reason },
            200,
            "no-store",
          );
        if (loader === undefined) return fail("unavailable");
        try {
          return await poolSearchCache.get(ctx.query.q.toLowerCase(), async () => {
            const val = await unwrapCg(() => loader(ctx.query.q, "interactive"));
            const pools: PoolSearchResultRow[] = val.pools.map((p) => ({
              ...p,
              reviewedSymbol:
                p.baseTokenMint !== null
                  ? (reviewedByMint.get(p.baseTokenMint)?.symbol ?? null)
                  : null,
            }));
            return { query: ctx.query.q, pools, observedAt: val.observedAt, reason: null };
          });
        } catch (err) {
          return fail(errReason(err));
        }
      },
    };

  const coinsScreenerRoute: Route<
    ParsedCoinsScreenerQuery,
    unknown,
    CoinsScreenerRouteResponse | Response
  > = {
    method: "GET",
    path: COINS_SCREENER_PATH,
    access: "public",
    limit: LIMIT,
    query: coinsScreenerQuerySchema,
    cache: { maxAgeS: 120, swrS: 300 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const loader = deps.coingecko.coinsMegafilter;
      const fail = (reason: string) =>
        json(
          {
            coins: [],
            order: ctx.query.order,
            page: ctx.query.page,
            tierRequired: reason === "plan_error" ? "analyst" : null,
            observedAt: deps.clock.now(),
            reason,
          },
          200,
          "no-store",
        );
      if (loader === undefined) return fail("unavailable");
      try {
        return await coinsCache.get(coinsScreenerCacheKey(ctx.query), async () => {
          const val = await unwrapCg(() => loader(ctx.query.params, "interactive"));
          return {
            coins: val.coins,
            order: ctx.query.order,
            page: ctx.query.page,
            tierRequired: null,
            observedAt: val.observedAt,
            reason: null,
          };
        });
      } catch (err) {
        return fail(errReason(err));
      }
    },
  };

  const onchainCategoriesRoute: Route<
    ParsedOnchainCategoriesQuery,
    unknown,
    OnchainCategoriesRouteResponse | Response
  > = {
    method: "GET",
    path: ONCHAIN_CATEGORIES_PATH,
    access: "public",
    limit: LIMIT,
    query: onchainCategoriesQuerySchema,
    cache: { maxAgeS: 300, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const { categoryId, network } = ctx.query;
      const fail = (reason: string) =>
        json(
          {
            categoryId,
            categories: [],
            pools: [],
            tierRequired: reason === "plan_error" ? "analyst" : null,
            observedAt: deps.clock.now(),
            reason,
          },
          200,
          "no-store",
        );
      const cacheKey = categoryId === null ? "list" : `pools:${categoryId}:${network}`;
      try {
        return await catCache.get(cacheKey, async () => {
          if (categoryId === null) {
            const loader = deps.coingecko.onchainCategories;
            if (loader === undefined) throw new Error("unavailable");
            const val = await unwrapCg(() => loader("interactive"));
            return {
              categoryId: null,
              categories: val.categories,
              pools: [],
              tierRequired: null,
              observedAt: val.observedAt,
              reason: null,
            };
          }
          const poolsLoader = deps.coingecko.onchainCategoryPools;
          if (poolsLoader === undefined) throw new Error("unavailable");
          const val = await unwrapCg(() => poolsLoader(categoryId, "interactive"));
          const now = deps.clock.now();
          const rawPools =
            network === "solana"
              ? val.pools.filter((p) => p.network === "solana" || p.baseTokenMint !== null)
              : val.pools;
          return {
            categoryId,
            categories: [],
            pools: rawPools.map((p) => enrichCategoryPool(p, reviewedByMint, now)),
            tierRequired: null,
            observedAt: val.observedAt,
            reason: null,
          };
        });
      } catch (err) {
        return fail(errReason(err));
      }
    },
  };

  return [verifiedMintsRoute, poolSearchRoute, coinsScreenerRoute, onchainCategoriesRoute];
}
