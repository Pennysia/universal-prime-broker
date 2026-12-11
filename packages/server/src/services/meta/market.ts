/**
 * GET /api/v1/market: market snapshot for the reviewed tokens, backed by CoinGecko's
 * /coins/markets and an in-memory SWR cache (fresh 2 m, stale 10 m, hard max <= 24 h).
 * When CoinGecko is unavailable or unwired, answers 200 with source: null and null fields
 * rather than synthesizing numbers or 500-ing the storefront.
 */
import type { CoinMarketItem } from "@upb/coingecko/endpoints/markets";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { encode } from "@upb/core/contract/codec";
import {
  type MarketSnapshot,
  MarketSnapshotSchema,
  type TokenMarket,
} from "@upb/core/contract/market";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { wire } from "./wire";

export const MARKET_CACHE_NAME = "meta.market";
export const MARKET_FRESH_MS = 120_000;
export const MARKET_STALE_MS = 600_000;
const CACHE_KEY = "reviewed";

function emptyTokenMarket(token: TokenInfo): TokenMarket {
  return {
    mint: token.mint,
    priceUsd: null,
    change1hPct: null,
    change24hPct: null,
    change7dPct: null,
    marketCapUsd: null,
    volume24hUsd: null,
    high24hUsd: null,
    low24hUsd: null,
    sparkline7d: null,
    observedAt: null,
  };
}

function emptySnapshot(tokens: readonly TokenInfo[], fetchedAt: UnixMs): MarketSnapshot {
  return {
    tokens: tokens.map(emptyTokenMarket),
    fetchedAt,
    source: null,
  };
}

function mapToken(token: TokenInfo, item: CoinMarketItem | undefined): TokenMarket {
  if (item === undefined) return emptyTokenMarket(token);
  return {
    mint: token.mint,
    priceUsd: item.priceUsd,
    change1hPct: item.change1hPct,
    change24hPct: item.change24hPct,
    change7dPct: item.change7dPct,
    marketCapUsd: item.marketCapUsd,
    volume24hUsd: item.volume24hUsd,
    high24hUsd: item.high24hUsd,
    low24hUsd: item.low24hUsd,
    sparkline7d: item.sparkline7d,
    observedAt: item.observedAt,
  };
}

function degradedResponse(snapshot: MarketSnapshot): Response {
  return new Response(encode(MarketSnapshotSchema, snapshot), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export interface MarketRouteDeps {
  coingecko: CoinGecko;
  cache: SwrCacheFactory;
  clock: Clock;
  tokens: readonly TokenInfo[];
}

export function marketRoute(deps: MarketRouteDeps): Route<unknown, unknown, unknown> {
  const { coingecko, clock, tokens } = deps;
  const swr = deps.cache.create<MarketSnapshot>(MARKET_CACHE_NAME, {
    freshMs: MARKET_FRESH_MS,
    staleMs: MARKET_STALE_MS,
    maxEntries: 1,
  });
  const ids = tokens.map((t) => t.coingeckoId).filter((id): id is string => id !== null);

  return {
    method: "GET",
    path: "/api/v1/market",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 30, swrS: 120 },
    deadlineMs: 6000,
    async handler() {
      const coinMarkets = (coingecko as Partial<CoinGeckoExtras>).coinMarkets;
      if (coinMarkets === undefined || ids.length === 0) {
        return degradedResponse(emptySnapshot(tokens, clock.now()));
      }
      try {
        const snapshot = await swr.get(CACHE_KEY, async () => {
          const result = await coinMarkets(ids, "interactive");
          if (!result.ok) throw new Error(`coingecko markets: ${result.reason}`);
          return {
            tokens: tokens.map((token) =>
              mapToken(
                token,
                token.coingeckoId === null ? undefined : result.value.get(token.coingeckoId),
              ),
            ),
            fetchedAt: clock.now(),
            source: "coingecko",
          };
        });
        return wire(MarketSnapshotSchema, snapshot);
      } catch {
        return degradedResponse(emptySnapshot(tokens, clock.now()));
      }
    },
  };
}
