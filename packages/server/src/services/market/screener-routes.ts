/**
 * CoinGecko Pro Trading Screener & Pre-Trade Token Intelligence routes (`access: "public"`):
 * - `GET /api/v1/market/screener` — parameterized Solana pool screener (CoinGecko megafilter)
 * - `GET /api/v1/tokens/:key/intel` — GT Score, authorities, holder share, pool reserve & alerts
 * Memory-only SWR caches (<= 24 h); zero startup calls; fails closed when CoinGecko unavailable.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import {
  isAddress,
  type Mint,
  type TokenInfo,
  mint as toMint,
  type UnixMs,
} from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { classifyAssetProfile, isRegulatedIssuerAsset } from "@upb/core/screener-score";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { type EnrichedScreenedPool, enrichScreenedPool } from "./screener-enrich";
import {
  intelQuerySchema,
  type ParsedIntelQuery,
  type ParsedScreenerRouteQuery,
  type ScreenerPresetId,
  screenerQueryCacheKey,
  screenerQuerySchema,
} from "./screener-logic";
import {
  emptyIntel,
  evaluateTokenIntel,
  maxPoolReserveUsd,
  type TokenIntelRouteResponse,
} from "./token-intel";

export type { TokenIntelRouteResponse } from "./token-intel";

export const SCREENER_PATH = "/api/v1/market/screener";
export const TOKEN_INTEL_PATH = "/api/v1/tokens/:key/intel";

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
  const bySymbol = new Map<string, Mint>();
  const reviewedByMint = new Map<string, TokenInfo>();
  for (const t of tokens) {
    bySymbol.set(t.symbol.toUpperCase(), t.mint);
    reviewedByMint.set(t.mint, t);
  }

  const screenerCache = deps.cache.create<ScreenerRouteResponse>("market.screener", {
    freshMs: 60_000,
    staleMs: 300_000,
    maxEntries: 64,
  });
  const intelCache = deps.cache.create<TokenIntelRouteResponse>("market.token_intel", {
    freshMs: 120_000,
    staleMs: 600_000,
    maxEntries: 200,
  });
  const deepIntelCache = deps.cache.create<TokenIntelRouteResponse>("market.token_intel_deep", {
    freshMs: 300_000,
    staleMs: 900_000,
    maxEntries: 128,
  });

  function resolveMint(rawKey: string | undefined): Mint | null {
    if (rawKey === undefined) return null;
    const key = rawKey.trim();
    if (key.length === 0 || key.length > 128) return null;
    const reviewed = bySymbol.get(key.toUpperCase());
    if (reviewed !== undefined) return reviewed;
    return isAddress(key) ? toMint(key) : null;
  }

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

  const intelRoute: Route<ParsedIntelQuery, unknown, TokenIntelRouteResponse | Response> = {
    method: "GET",
    path: TOKEN_INTEL_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: intelQuerySchema,
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const targetMint = resolveMint(ctx.params["key"]);
      if (targetMint === null) {
        throw new ApiError("bad_request", "invalid token symbol or mint", { reason: "key" });
      }
      const deep = ctx.query.deep;
      const reviewed = reviewedByMint.get(targetMint) ?? null;
      const {
        solanaTokenInfo,
        solanaTopHolders,
        solanaTopTraders,
        solanaHoldersChart,
        tokenPools,
      } = deps.coingecko;
      if (
        solanaTokenInfo === undefined &&
        solanaTopHolders === undefined &&
        tokenPools === undefined
      ) {
        return json(emptyIntel(targetMint, reviewed, "unavailable"), 200, "no-store");
      }

      const activeCache = deep ? deepIntelCache : intelCache;
      try {
        return await activeCache.get(targetMint, async () => {
          const [infoRes, poolsRes, tradersRes, chartRes] = await Promise.all([
            solanaTokenInfo?.load(targetMint, "interactive").catch(() => null) ??
              Promise.resolve(null),
            tokenPools?.(targetMint, "interactive").catch(() => null) ?? Promise.resolve(null),
            deep && solanaTopTraders !== undefined
              ? solanaTopTraders.load(targetMint, "interactive").catch(() => null)
              : Promise.resolve(null),
            deep && solanaHoldersChart !== undefined
              ? solanaHoldersChart.load(targetMint, "7", "interactive").catch(() => null)
              : Promise.resolve(null),
          ]);

          const info = infoRes?.ok ? infoRes.value : null;
          const pools = poolsRes?.ok ? poolsRes.value : null;
          // Only query top_holders when token/info did not already provide top-10 distribution.
          const needHolders = info?.holderDistribution?.top10Pct == null;
          const holdersRes =
            needHolders && solanaTopHolders !== undefined
              ? await solanaTopHolders.load(targetMint, "interactive").catch(() => null)
              : null;
          const holders = holdersRes?.ok ? holdersRes.value : null;
          if (info === null && holders === null && pools === null) {
            const firstReason =
              (infoRes && !infoRes.ok ? infoRes.reason : null) ??
              (holdersRes && !holdersRes.ok ? holdersRes.reason : null) ??
              (poolsRes && !poolsRes.ok ? poolsRes.reason : null) ??
              "unreachable";
            throw new Error(firstReason);
          }

          const top10Pct = info?.holderDistribution?.top10Pct ?? holders?.top10Pct ?? null;
          const top20Pct = holders?.top20Pct ?? null;
          const topPoolReserveUsd = pools !== null ? maxPoolReserveUsd(pools) : null;
          const { alerts, riskLevel } = evaluateTokenIntel({
            info,
            top10Pct,
            topPoolReserveUsd,
            isReviewed: reviewed !== null,
            isRegulatedIssuer: isRegulatedIssuerAsset(reviewed),
          });

          return {
            mint: targetMint,
            reviewedSymbol: reviewed?.symbol ?? null,
            assetProfile: classifyAssetProfile(reviewed),
            info,
            top10Pct,
            top20Pct,
            topPoolReserveUsd,
            poolCount: pools?.length ?? 0,
            alerts,
            riskLevel,
            topTraders: tradersRes?.ok ? tradersRes.value.traders : null,
            holdersChart: chartRes?.ok ? chartRes.value : null,
            observedAt: deps.clock.now(),
            reason: null,
          };
        });
      } catch (err) {
        const reason = err instanceof Error && err.message.length > 0 ? err.message : "unreachable";
        return json(emptyIntel(targetMint, reviewed, reason), 200, "no-store");
      }
    },
  };

  return [screenerRoute, intelRoute];
}
