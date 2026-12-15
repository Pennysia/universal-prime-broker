/**
 * Expanded 400+ Solana ecosystem token universe loader (`GET /api/v1/tokens/universe`).
 * Merges curated `REVIEWED_TOKENS` (`tier: "reviewed"`, `verified: true`), up to 500 live CoinGecko
 * `solana-ecosystem` coins mapped to base58 Solana mints (`tier: "ecosystem"`), and optional
 * Tokens.xyz v2 curated Solana lists when `TOKENS_XYZ_API_KEY` is configured.
 */
import type { CoinMarketItem } from "@upb/coingecko/endpoints/markets";
import type { EcosystemCoin } from "@upb/coingecko/endpoints/solana-universe";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import { EMPTY_TOKENS_XYZ_CATALOG, fetchTokensXyzCatalog } from "./tokens-xyz-catalog";
import {
  buildEcosystemUniverseRow,
  buildReviewedUniverseRow,
  buildTokensXyzUniverseRow,
  matchesUniverseQuery,
} from "./universe-rows";

const UNIVERSE_FRESH_MS = 60_000;
const UNIVERSE_STALE_MS = 5 * 60_000;
const UNIVERSE_BUILD_TIMEOUT_MS = 9_500;
const PERPS_SOFT_TIMEOUT_MS = 4_000;
const DEFAULT_LIMIT = 1000;
const EXTRA_CG_MARKETS_CAP = 250;

function withSoftTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  fallback: T,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const signal =
    parent !== undefined ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  return new Promise<T>((resolve) => {
    timer = globalThis.setTimeout(() => {
      controller.abort();
      resolve(fallback);
    }, ms);
    work(signal)
      .then(resolve, () => resolve(fallback))
      .finally(() => {
        if (timer !== null) globalThis.clearTimeout(timer);
      });
  });
}

export type TokenTier = "reviewed" | "ecosystem";

export interface UniverseToken {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly tier: TokenTier;
  readonly verified: boolean;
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
  readonly maxPerpLeverage: number | null;
  readonly perpVenues: readonly string[];
}

export interface TokenUniverseResponse {
  readonly totalCount: number;
  readonly reviewedCount: number;
  readonly ecosystemCount: number;
  readonly tokens: readonly UniverseToken[];
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | "coingecko+tokens.xyz" | "catalog";
}

export type PerpVenuesMapLoader = (
  signal?: AbortSignal,
) => Promise<ReadonlyMap<string, readonly string[]>>;

export type PerpMaxLeverageMapLoader = (
  signal?: AbortSignal,
) => Promise<ReadonlyMap<string, number>>;

export interface UniverseLoaderDeps {
  readonly coingecko: Partial<
    Pick<CoinGeckoExtras, "coinMarkets" | "solanaPlatformIndex" | "solanaEcosystem">
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly fetch?: FetchFn;
  readonly tokensXyzApiKey?: Secret | null;
  readonly getPerpVenues?: PerpVenuesMapLoader;
  readonly getPerpMaxLeverage?: PerpMaxLeverageMapLoader;
}

export interface UniverseLoader {
  load(options?: {
    q?: string;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<TokenUniverseResponse>;
}

export function createUniverseLoader(deps: UniverseLoaderDeps): UniverseLoader {
  const reviewed = deps.tokens ?? REVIEWED_TOKENS;
  const swr = deps.cache.create<TokenUniverseResponse>("market.universe", {
    freshMs: UNIVERSE_FRESH_MS,
    staleMs: UNIVERSE_STALE_MS,
    maxEntries: 2,
  });

  async function build(signal?: AbortSignal): Promise<TokenUniverseResponse> {
    const cg = deps.coingecko;
    const reviewedIds = reviewed
      .map((t) => t.coingeckoId)
      .filter((id): id is string => id !== null);
    const emptyPerps = new Map<string, readonly string[]>();
    const emptyLev = new Map<string, number>();
    const { getPerpVenues, getPerpMaxLeverage, tokensXyzApiKey, fetch: fetchFn } = deps;

    const [ecoRes, platRes, revMarketsRes, perpsMap, perpLevMap, txyz] = await Promise.all([
      cg.solanaEcosystem ? cg.solanaEcosystem("interactive").catch(() => null) : null,
      cg.solanaPlatformIndex ? cg.solanaPlatformIndex("interactive").catch(() => null) : null,
      cg.coinMarkets && reviewedIds.length > 0
        ? cg.coinMarkets(reviewedIds, "interactive").catch(() => null)
        : null,
      getPerpVenues
        ? withSoftTimeout((s) => getPerpVenues(s), PERPS_SOFT_TIMEOUT_MS, emptyPerps, signal)
        : Promise.resolve(emptyPerps),
      getPerpMaxLeverage
        ? withSoftTimeout((s) => getPerpMaxLeverage(s), PERPS_SOFT_TIMEOUT_MS, emptyLev, signal)
        : Promise.resolve(emptyLev),
      tokensXyzApiKey != null && fetchFn !== undefined
        ? fetchTokensXyzCatalog({ apiKey: tokensXyzApiKey, fetchFn, ...(signal ? { signal } : {}) })
        : Promise.resolve(EMPTY_TOKENS_XYZ_CATALOG),
    ]);

    const ecoList: readonly EcosystemCoin[] = ecoRes?.ok ? ecoRes.value : [];
    const byCoinId = platRes?.ok ? platRes.value.byCoinId : new Map<string, string>();
    const byMintMeta = platRes?.ok ? platRes.value.byMint : new Map();
    const revMarkets: ReadonlyMap<string, CoinMarketItem> = revMarketsRes?.ok
      ? revMarketsRes.value
      : new Map();
    const ecoById = new Map<string, EcosystemCoin>();
    for (const c of ecoList) ecoById.set(c.id, c);

    const seenMints = new Set<string>();
    const merged: UniverseToken[] = [];

    for (const t of reviewed) {
      seenMints.add(t.mint);
      const m = t.coingeckoId !== null ? revMarkets.get(t.coingeckoId) : undefined;
      const eco = t.coingeckoId !== null ? ecoById.get(t.coingeckoId) : undefined;
      merged.push(buildReviewedUniverseRow(t, m, eco, perpsMap, perpLevMap));
    }

    let ecosystemCount = 0;
    for (const c of ecoList) {
      const solMint = byCoinId.get(c.id);
      if (solMint === undefined || seenMints.has(solMint)) continue;
      seenMints.add(solMint);
      ecosystemCount += 1;
      merged.push(buildEcosystemUniverseRow(solMint, c, txyz, perpsMap, perpLevMap));
    }

    const pendingTxyz = txyz.tokens.filter((t) => !seenMints.has(t.mint));
    const extraCgIds = [
      ...new Set(
        pendingTxyz
          .map((t) => byMintMeta.get(t.mint)?.id)
          .filter((id): id is string => id !== undefined && !revMarkets.has(id)),
      ),
    ].slice(0, EXTRA_CG_MARKETS_CAP);
    const extraMarketsRes =
      cg.coinMarkets && extraCgIds.length > 0
        ? await cg.coinMarkets(extraCgIds, "interactive").catch(() => null)
        : null;
    const extraMarkets: ReadonlyMap<string, CoinMarketItem> = extraMarketsRes?.ok
      ? extraMarketsRes.value
      : new Map();

    for (const t of pendingTxyz) {
      if (seenMints.has(t.mint)) continue;
      seenMints.add(t.mint);
      ecosystemCount += 1;
      const cgMeta = byMintMeta.get(t.mint);
      const cgMarket =
        cgMeta !== undefined
          ? (extraMarkets.get(cgMeta.id) ?? revMarkets.get(cgMeta.id))
          : undefined;
      merged.push(buildTokensXyzUniverseRow(t, cgMeta, perpsMap, perpLevMap, cgMarket));
    }

    const usedCg = ecoList.length > 0 || revMarkets.size > 0;
    const source = usedCg
      ? "coingecko"
      : txyz.tokens.length > 0
        ? "coingecko+tokens.xyz"
        : "catalog";
    return {
      totalCount: merged.length,
      reviewedCount: reviewed.length,
      ecosystemCount,
      tokens: merged,
      observedAt: deps.clock.now(),
      source,
    };
  }

  return {
    async load(options = {}) {
      // Never tie the shared SWR flight to one caller's abort signal; bound internally instead.
      const full = await swr.get("universe", async (sig) => {
        const controller = new AbortController();
        let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
        try {
          return await new Promise<TokenUniverseResponse>((resolve, reject) => {
            timer = globalThis.setTimeout(() => {
              controller.abort();
              reject(new Error("universe build timeout"));
            }, UNIVERSE_BUILD_TIMEOUT_MS);
            build(AbortSignal.any([sig, controller.signal])).then(resolve, reject);
          });
        } finally {
          if (timer !== null) globalThis.clearTimeout(timer);
        }
      });
      const q = options.q?.trim() ?? "";
      const limit = options.limit ?? DEFAULT_LIMIT;
      if (q === "" && limit >= full.tokens.length) return full;
      const filtered =
        q === "" ? full.tokens : full.tokens.filter((t) => matchesUniverseQuery(t, q));
      const sliced = filtered.slice(0, limit);
      const reviewedCount = sliced.filter((t) => t.tier === "reviewed").length;
      return {
        totalCount: filtered.length,
        reviewedCount,
        ecosystemCount: sliced.length - reviewedCount,
        tokens: sliced,
        observedAt: full.observedAt,
        source: full.source,
      };
    },
  };
}
