/**
 * CoinGecko Pro Trading Screener & Pre-Trade Token Intelligence routes (`access: "public"`):
 * - `GET /api/v1/market/screener` — parameterized Solana pool screener (CoinGecko megafilter)
 * - `GET /api/v1/tokens/:key/intel` — GT Score, authorities, holder share, pool reserve & alerts
 * Memory-only SWR caches (<= 24 h); zero startup calls; fails closed when CoinGecko unavailable.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { type EnrichedScreenedPool, enrichScreenedPool } from "./screener-enrich";
import {
  type ParsedScreenerRouteQuery,
  type ScreenerPresetId,
  screenerQueryCacheKey,
  screenerQuerySchema,
} from "./screener-logic";
import { createTokenIntelRoute, TOKEN_INTEL_ROUTE_PATH } from "./token-intel-route";

export type { TokenIntelRouteResponse } from "./token-intel";

export const SCREENER_PATH = "/api/v1/market/screener";
export const TOKEN_INTEL_PATH = TOKEN_INTEL_ROUTE_PATH;

export interface ScreenerRouteResponse {
  readonly preset: ScreenerPresetId;
  readonly pools: readonly EnrichedScreenedPool[];
  readonly observedAt: UnixMs;
  readonly reason: string | null;
}

export interface ScreenerRoutesDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      | "solanaPoolScreener"
      | "solanaTokenInfo"
      | "solanaTopHolders"
      | "solanaTopTraders"
      | "solanaHoldersChart"
    >
  > &
    Partial<Pick<CoinGecko, "tokenPools">>;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export function createScreenerRoutes(deps: ScreenerRoutesDeps): readonly AnyRoute[] {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const reviewedByMint = new Map<string, TokenInfo>();
  for (const t of tokens) {
    reviewedByMint.set(t.mint, t);
  }

  const screenerCache = deps.cache.create<ScreenerRouteResponse>("market.screener", {
    freshMs: 60_000,
    staleMs: 300_000,
    maxEntries: 64,
  });

  const screenerRoute: Route<ParsedScreenerRouteQuery, unknown, ScreenerRouteResponse | Response> =
    {
      method: "GET",
      path: SCREENER_PATH,
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      query: screenerQuerySchema,
      cache: { maxAgeS: 60, swrS: 300 },
      deadlineMs: 10_000,
      async handler(ctx) {
        const loader = deps.coingecko.solanaPoolScreener;
        if (loader === undefined) {
          return json(
            {
              preset: ctx.query.preset,
              pools: [],
              observedAt: deps.clock.now(),
              reason: "unavailable",
            },
            200,
            "no-store",
          );
        }
        const key = screenerQueryCacheKey(ctx.query);
        try {
          return await screenerCache.get(key, async () => {
            const res = await loader.screen(ctx.query.query, "interactive").catch(() => ({
              ok: false as const,
              reason: "unreachable",
              retryAt: null,
            }));
            if (!res.ok) throw new Error(res.reason);
            const now = deps.clock.now();
            const pools = res.value.map((p) => enrichScreenedPool(p, reviewedByMint, now));
            return {
              preset: ctx.query.preset,
              pools,
              observedAt: now,
              reason: null,
            };
          });
        } catch (err) {
          const reason =
            err instanceof Error && err.message.length > 0 ? err.message : "unreachable";
          return json(
            {
              preset: ctx.query.preset,
              pools: [],
              observedAt: deps.clock.now(),
              reason,
            },
            200,
            "no-store",
          );
        }
      },
    };

  return [screenerRoute, createTokenIntelRoute(deps)];
}
