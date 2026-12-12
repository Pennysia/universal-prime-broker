/**
 * CoinGecko Analyst Pro market routes:
 * - `GET /api/v1/market/derivatives` (top exchanges + top 40 perp contracts by OI)
 * - `GET /api/v1/market/pools/top` (top 20 deepest Solana DEX pools)
 * - `GET /api/v1/tokens/:key/top-holders` (Solana top holders concentration for reviewed symbol or mint)
 * Every route declares `access: "public"`, uses memory-only SWR <= 24 h, and fails closed.
 */
import type { DerivativeExchange, DerivativeTicker } from "@upb/coingecko/endpoints/derivatives";
import type { SolanaMegafilterPool } from "@upb/coingecko/endpoints/pools-megafilter";
import type { TokenHolder } from "@upb/coingecko/endpoints/top-holders";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import {
  isAddress,
  type Mint,
  type TokenInfo,
  mint as toMint,
  type UnixMs,
} from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";

export const DERIVATIVES_PATH = "/api/v1/market/derivatives";
export const TOP_POOLS_PATH = "/api/v1/market/pools/top";
export const TOKEN_HOLDERS_PATH = "/api/v1/tokens/:key/top-holders";

export interface DerivativesRouteResponse {
  readonly exchanges: readonly DerivativeExchange[];
  readonly tickers: readonly DerivativeTicker[];
  readonly observedAt: UnixMs;
}

export interface TopPoolsRouteResponse {
  readonly pools: readonly SolanaMegafilterPool[];
  readonly observedAt: UnixMs;
}

export interface TokenHoldersRouteResponse {
  readonly mint: Mint;
  readonly holders: readonly TokenHolder[];
  readonly top10Pct: number | null;
  readonly top20Pct: number | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface AnalystRoutesDeps {
  readonly coingecko: Partial<
    Pick<CoinGeckoExtras, "derivatives" | "solanaTopPools" | "solanaTopHolders">
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export function createAnalystRoutes(deps: AnalystRoutesDeps): readonly AnyRoute[] {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const bySymbol = new Map<string, Mint>();
  for (const t of tokens) {
    bySymbol.set(t.symbol.toUpperCase(), t.mint);
  }

  const derivCache = deps.cache.create<DerivativesRouteResponse>("market.analyst.derivatives", {
    freshMs: 60_000,
    staleMs: 180_000,
    maxEntries: 2,
  });
  const poolsCache = deps.cache.create<TopPoolsRouteResponse>("market.analyst.top_pools", {
    freshMs: 60_000,
    staleMs: 180_000,
    maxEntries: 2,
  });
  const holdersCache = deps.cache.create<TokenHoldersRouteResponse>("market.analyst.holders", {
    freshMs: 120_000,
    staleMs: 300_000,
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

  const derivativesRoute: Route<unknown, unknown, DerivativesRouteResponse | Response> = {
    method: "GET",
    path: DERIVATIVES_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 180 },
    deadlineMs: 8_000,
    async handler() {
      const loader = deps.coingecko.derivatives;
      if (loader === undefined) {
        return json({ exchanges: [], tickers: [], observedAt: deps.clock.now() }, 200, "no-store");
      }
      const data = await derivCache.get("all", async () => {
        const [exRes, tkRes] = await Promise.all([
          loader.exchanges("interactive").catch(() => ({ ok: false as const })),
          loader.tickers("interactive").catch(() => ({ ok: false as const })),
        ]);
        return {
          exchanges: exRes.ok ? exRes.value : [],
          tickers: tkRes.ok ? tkRes.value : [],
          observedAt: deps.clock.now(),
        };
      });
      if (data.exchanges.length === 0 && data.tickers.length === 0) {
        derivCache.delete("all");
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const topPoolsRoute: Route<unknown, unknown, TopPoolsRouteResponse | Response> = {
    method: "GET",
    path: TOP_POOLS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 180 },
    deadlineMs: 8_000,
    async handler() {
      const loader = deps.coingecko.solanaTopPools;
      if (loader === undefined) {
        return json({ pools: [], observedAt: deps.clock.now() }, 200, "no-store");
      }
      const data = await poolsCache.get("solana", async () => {
        const res = await loader.load("interactive").catch(() => ({ ok: false as const }));
        return {
          pools: res.ok ? res.value : [],
          observedAt: deps.clock.now(),
        };
      });
      if (data.pools.length === 0) {
        poolsCache.delete("solana");
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  const holdersRoute: Route<unknown, unknown, TokenHoldersRouteResponse | Response> = {
    method: "GET",
    path: TOKEN_HOLDERS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 300 },
    deadlineMs: 8_000,
    async handler(ctx) {
      const targetMint = resolveMint(ctx.params["key"]);
      if (targetMint === null) {
        throw new ApiError("bad_request", "invalid token symbol or mint", { reason: "key" });
      }
      const loader = deps.coingecko.solanaTopHolders;
      if (loader === undefined) {
        return json(
          {
            mint: targetMint,
            holders: [],
            top10Pct: null,
            top20Pct: null,
            observedAt: null,
            reason: "unavailable",
          },
          200,
          "no-store",
        );
      }
      const data = await holdersCache.get(targetMint, async () => {
        const res = await loader.load(targetMint, "interactive").catch(() => ({
          ok: false as const,
          reason: "unreachable",
          retryAt: null,
        }));
        if (!res.ok) {
          return {
            mint: targetMint,
            holders: [],
            top10Pct: null,
            top20Pct: null,
            observedAt: null,
            reason: res.reason,
          };
        }
        return {
          mint: res.value.mint,
          holders: res.value.holders,
          top10Pct: res.value.top10Pct,
          top20Pct: res.value.top20Pct,
          observedAt: res.value.observedAt,
          reason: null,
        };
      });
      if (data.reason !== null) {
        holdersCache.delete(targetMint);
        return json(data, 200, "no-store");
      }
      return data;
    },
  };

  return [derivativesRoute, topPoolsRoute, holdersRoute];
}
