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
import type { JupiterStatsLoader, JupiterTokenStats } from "./jupiter-stats";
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
    holders: null,
    liquidityUsd: null,
    buySharePct: null,
    buyVolume24hUsd: null,
    sellVolume24hUsd: null,
    volumeChange24hPct: null,
    sparkline7d: null,
    observedAt: null,
  };
}

function posOrNull(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

function emptySnapshot(tokens: readonly TokenInfo[], fetchedAt: UnixMs): MarketSnapshot {
  return {
    tokens: tokens.map(emptyTokenMarket),
    fetchedAt,
    source: null,
  };
}

function mapToken(
  token: TokenInfo,
  item: CoinMarketItem | undefined,
  jup: JupiterTokenStats | undefined,
  now: UnixMs,
): TokenMarket {
  const cgVol = posOrNull(item?.volume24hUsd);
  const cgMcap = posOrNull(item?.marketCapUsd);
  // Treat a CoinGecko row with zero/missing volume AND missing 24h change (e.g. frozen/delisted ID
  // like `drift-staked-sol`) as stale when Jupiter Token API v2 has a live on-chain price.
  const cgDead =
    item === undefined || (cgVol === null && item.change24hPct === null && jup?.priceUsd != null);

  if (cgDead) {
    return {
      ...emptyTokenMarket(token),
      priceUsd: jup?.priceUsd ?? item?.priceUsd ?? null,
      change24hPct: jup?.change24hPct ?? null,
      marketCapUsd: jup?.marketCapUsd ?? cgMcap,
      volume24hUsd: jup?.volume24hUsd ?? null,
      holders: jup?.holders ?? null,
      liquidityUsd: jup?.liquidityUsd ?? null,
      buySharePct: jup?.buySharePct ?? null,
      buyVolume24hUsd: jup?.buyVolume24hUsd ?? null,
      sellVolume24hUsd: jup?.sellVolume24hUsd ?? null,
      volumeChange24hPct: jup?.volumeChange24hPct ?? null,
      observedAt: jup?.priceUsd != null ? now : (item?.observedAt ?? null),
    };
  }
  return {
    mint: token.mint,
    priceUsd: item.priceUsd,
    change1hPct: item.change1hPct,
    change24hPct: item.change24hPct,
    change7dPct: item.change7dPct,
    marketCapUsd: cgMcap,
    volume24hUsd: cgVol,
    high24hUsd: item.high24hUsd,
    low24hUsd: item.low24hUsd,
    holders: jup?.holders ?? null,
    liquidityUsd: jup?.liquidityUsd ?? null,
    buySharePct: jup?.buySharePct ?? null,
    buyVolume24hUsd: jup?.buyVolume24hUsd ?? null,
    sellVolume24hUsd: jup?.sellVolume24hUsd ?? null,
    volumeChange24hPct: jup?.volumeChange24hPct ?? null,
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
  loadJupiterStats?: JupiterStatsLoader;
}

export function marketRoute(deps: MarketRouteDeps): Route<unknown, unknown, unknown> {
  const { coingecko, clock, tokens, loadJupiterStats } = deps;
  const swr = deps.cache.create<MarketSnapshot>(MARKET_CACHE_NAME, {
    freshMs: MARKET_FRESH_MS,
    staleMs: MARKET_STALE_MS,
    maxEntries: 1,
  });
  const ids = tokens.map((t) => t.coingeckoId).filter((id): id is string => id !== null);
  const mints = tokens.map((t) => t.mint);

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
        const snapshot = await swr.get(CACHE_KEY, async (signal) => {
          const [result, jupStats] = await Promise.all([
            coinMarkets(ids, "interactive"),
            loadJupiterStats !== undefined
              ? loadJupiterStats(mints, signal).catch(() => new Map<string, JupiterTokenStats>())
              : Promise.resolve(new Map<string, JupiterTokenStats>()),
          ]);
          if (!result.ok) throw new Error(`coingecko markets: ${result.reason}`);
          const now = clock.now();
          return {
            tokens: tokens.map((token) =>
              mapToken(
                token,
                token.coingeckoId === null ? undefined : result.value.get(token.coingeckoId),
                jupStats.get(token.mint),
                now,
              ),
            ),
            fetchedAt: now,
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
