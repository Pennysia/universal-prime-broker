/**
 * CEX vs. Solana DEX Orderbook Depth Benchmark route (`GET /api/v1/tokens/:key/cex-depth`):
 * - Uses CoinGecko `coinTickers(coinId)` (works on all Demo+ tiers) filtered to major spot
 *   CEXes (Binance, Coinbase, Bybit, OKX, Kraken).
 * - Public route (`access: "public"`), memory-only SWR cache (<= 24h), fails closed.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import { isAddress, type Mint, type TokenInfo, mint as toMint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import {
  type CexDepthSummary,
  type CexVenueDepth,
  emptyCexSummary,
  type MajorCexId,
  matchMajorCex,
  selectMajorCexVenues,
  type TokenCexDepthResponse,
} from "./token-cex-select";

export {
  type CexDepthSummary,
  type CexVenueDepth,
  type MajorCexId,
  matchMajorCex,
  selectMajorCexVenues,
  type TokenCexDepthResponse,
};

export const TOKEN_CEX_DEPTH_ROUTE_PATH = "/api/v1/tokens/:key/cex-depth";
export const CEX_DEPTH_FRESH_MS = 3 * 60_000;
export const CEX_DEPTH_STALE_MS = 10 * 60_000;

const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export interface TokenCexDepthRouteDeps {
  readonly coingecko: Partial<Pick<CoinGeckoExtras, "coinTickers" | "solanaPlatformIndex">>;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly resolveCoingeckoId?: (mint: Mint) => Promise<string | null>;
}

function unavailableCex(
  key: string,
  targetMint: string | null,
  coinId: string | null,
  reason: string,
): TokenCexDepthResponse {
  return {
    key,
    mint: targetMint,
    coinId,
    venues: [],
    summary: emptyCexSummary(),
    source: null,
    observedAt: null,
    reason,
  };
}

class CexLoadError extends Error {
  constructor(
    readonly reason: string,
    readonly targetMint: string | null,
    readonly coinId: string | null,
  ) {
    super(reason);
  }
}

export function createTokenCexDepthRoute(
  deps: TokenCexDepthRouteDeps,
): Route<unknown, unknown, TokenCexDepthResponse | Response> {
  const bySymbol = new Map<string, TokenInfo>();
  const byMint = new Map<string, TokenInfo>();
  for (const t of deps.tokens ?? REVIEWED_TOKENS) {
    bySymbol.set(t.symbol.toUpperCase(), t);
    byMint.set(t.mint, t);
  }

  const swr = deps.cache.create<TokenCexDepthResponse>("market.token_cex_depth", {
    freshMs: CEX_DEPTH_FRESH_MS,
    staleMs: CEX_DEPTH_STALE_MS,
    maxEntries: 200,
  });

  async function resolveKey(raw: string): Promise<{ mint: string | null; coinId: string | null }> {
    const reviewed = bySymbol.get(raw.toUpperCase()) ?? byMint.get(raw);
    if (reviewed !== undefined) {
      return { mint: reviewed.mint, coinId: reviewed.coingeckoId };
    }
    if (isAddress(raw)) {
      const targetMint = toMint(raw);
      let coinId: string | null = null;
      if (deps.resolveCoingeckoId !== undefined) {
        coinId = await deps.resolveCoingeckoId(targetMint).catch(() => null);
      } else if (deps.coingecko.solanaPlatformIndex !== undefined) {
        const idx = await deps.coingecko.solanaPlatformIndex("interactive").catch(() => null);
        coinId = idx?.ok ? (idx.value.byMint.get(targetMint)?.id ?? null) : null;
      }
      return { mint: targetMint, coinId };
    }
    const slug = raw.toLowerCase();
    if (COIN_ID_RE.test(slug)) {
      return { mint: null, coinId: slug };
    }
    throw new ApiError("bad_request", "invalid token symbol, mint, or coin id", { reason: "key" });
  }

  return {
    method: "GET",
    path: TOKEN_CEX_DEPTH_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 300 },
    deadlineMs: 8_000,
    async handler(ctx) {
      const rawKey = ctx.params["key"]?.trim() ?? "";
      if (rawKey.length === 0 || rawKey.length > 128) {
        throw new ApiError("bad_request", "invalid token symbol, mint, or coin id", {
          reason: "key",
        });
      }

      const resolved = await resolveKey(rawKey);
      const loader = deps.coingecko.coinTickers;
      if (loader === undefined) {
        return json(
          unavailableCex(rawKey, resolved.mint, resolved.coinId, "unavailable"),
          200,
          "no-store",
        );
      }
      if (resolved.coinId === null) {
        return json(
          unavailableCex(rawKey, resolved.mint, null, "no_coingecko_id"),
          200,
          "no-store",
        );
      }

      const coinId = resolved.coinId;
      try {
        return await swr.get(coinId, async () => {
          const res = await loader(coinId, "interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }));
          if (!res.ok) throw new CexLoadError(res.reason, resolved.mint, coinId);

          const { venues, summary } = selectMajorCexVenues(res.value.tickers);
          return {
            key: rawKey,
            mint: resolved.mint,
            coinId,
            venues,
            summary,
            source: "coingecko",
            observedAt: res.value.observedAt,
            reason: null,
          };
        });
      } catch (err) {
        if (err instanceof CexLoadError) {
          return json(
            unavailableCex(rawKey, err.targetMint, err.coinId, err.reason),
            200,
            "no-store",
          );
        }
        return json(unavailableCex(rawKey, resolved.mint, coinId, "unreachable"), 200, "no-store");
      }
    },
  };
}
