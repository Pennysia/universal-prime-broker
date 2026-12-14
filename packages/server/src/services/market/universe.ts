/**
 * Expanded 200+ Solana ecosystem token universe loader (`GET /api/v1/tokens/universe`).
 * Merges the 67 curated `REVIEWED_TOKENS` (`tier: "reviewed"`) with the top 200 live CoinGecko
 * `solana-ecosystem` coins mapped to verified base58 Solana mints (`tier: "ecosystem"`),
 * deduplicated by mint (reviewed wins), and tagged with live perp venue availability.
 */
import type { CoinMarketItem } from "@upb/coingecko/endpoints/markets";
import type { EcosystemCoin } from "@upb/coingecko/endpoints/solana-universe";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import { resolvePerpSymbol } from "./orderbook";

const UNIVERSE_FRESH_MS = 60_000;
const UNIVERSE_STALE_MS = 5 * 60_000;
const UNIVERSE_BUILD_TIMEOUT_MS = 9_500;
const PERPS_SOFT_TIMEOUT_MS = 4_000;
const DEFAULT_LIMIT = 300;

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
  readonly source: "coingecko" | "catalog";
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

function perpLookup(
  symbol: string,
  perpsBySymbol: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const mapped = resolvePerpSymbol(symbol);
  const key = (mapped ?? symbol).trim().toUpperCase();
  return perpsBySymbol.get(key) ?? [];
}

function perpLeverageLookup(
  symbol: string,
  leverageBySymbol: ReadonlyMap<string, number>,
): number | null {
  const mapped = resolvePerpSymbol(symbol);
  const key = (mapped ?? symbol).trim().toUpperCase();
  const raw = leverageBySymbol.get(key);
  if (raw === undefined || !Number.isFinite(raw)) return null;
  const floored = Math.floor(raw);
  return floored >= 2 ? floored : null;
}

function matchesQuery(token: UniverseToken, q: string): boolean {
  const lower = q.toLowerCase();
  return (
    token.symbol.toLowerCase().includes(lower) ||
    token.name.toLowerCase().includes(lower) ||
    token.mint === q ||
    token.mint.toLowerCase().startsWith(lower)
  );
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

    const [ecoRes, platRes, revMarketsRes, perpsMap, perpLevMap] = await Promise.all([
      cg.solanaEcosystem ? cg.solanaEcosystem("interactive").catch(() => null) : null,
      cg.solanaPlatformIndex ? cg.solanaPlatformIndex("interactive").catch(() => null) : null,
      cg.coinMarkets && reviewedIds.length > 0
        ? cg.coinMarkets(reviewedIds, "interactive").catch(() => null)
        : null,
      deps.getPerpVenues
        ? withSoftTimeout(
            (s) => deps.getPerpVenues?.(s) ?? Promise.resolve(new Map<string, readonly string[]>()),
            PERPS_SOFT_TIMEOUT_MS,
            new Map<string, readonly string[]>(),
            signal,
          )
        : Promise.resolve(new Map<string, readonly string[]>()),
      deps.getPerpMaxLeverage
        ? withSoftTimeout(
            (s) => deps.getPerpMaxLeverage?.(s) ?? Promise.resolve(new Map<string, number>()),
            PERPS_SOFT_TIMEOUT_MS,
            new Map<string, number>(),
            signal,
          )
        : Promise.resolve(new Map<string, number>()),
    ]);

    const ecoList: readonly EcosystemCoin[] = ecoRes?.ok ? ecoRes.value : [];
    const byCoinId = platRes?.ok ? platRes.value.byCoinId : new Map<string, string>();
    const revMarkets: ReadonlyMap<string, CoinMarketItem> = revMarketsRes?.ok
      ? revMarketsRes.value
      : new Map();
    const ecoById = new Map<string, EcosystemCoin>();
    for (const c of ecoList) ecoById.set(c.id, c);

    const seenMints = new Set<string>();
    const merged: UniverseToken[] = [];

    // 1. All reviewed tokens first (reviewed wins on mint deduplication).
    for (const t of reviewed) {
      seenMints.add(t.mint);
      const m = t.coingeckoId !== null ? revMarkets.get(t.coingeckoId) : undefined;
      const eco = t.coingeckoId !== null ? ecoById.get(t.coingeckoId) : undefined;
      const venues = perpLookup(t.symbol, perpsMap);
      const maxPerpLeverage = perpLeverageLookup(t.symbol, perpLevMap);
      merged.push({
        mint: t.mint,
        symbol: t.symbol,
        name: t.name,
        tier: "reviewed",
        decimals: t.decimals,
        program: t.program,
        coingeckoId: t.coingeckoId,
        logoUrl: t.logoUrl ?? eco?.logoUrl ?? null,
        priceUsd: m?.priceUsd ?? eco?.priceUsd ?? null,
        change1hPct: m?.change1hPct ?? eco?.change1hPct ?? null,
        change24hPct: m?.change24hPct ?? eco?.change24hPct ?? null,
        change7dPct: m?.change7dPct ?? eco?.change7dPct ?? null,
        marketCapUsd: m?.marketCapUsd ?? eco?.marketCapUsd ?? null,
        marketCapRank: eco?.marketCapRank ?? null,
        volume24hUsd: m?.volume24hUsd ?? eco?.volume24hUsd ?? null,
        high24hUsd: m?.high24hUsd ?? eco?.high24hUsd ?? null,
        low24hUsd: m?.low24hUsd ?? eco?.low24hUsd ?? null,
        sparkline7d: m?.sparkline7d ?? eco?.sparkline7d ?? null,
        hasPerp: venues.length > 0,
        maxPerpLeverage,
        perpVenues: venues,
      });
    }

    // 2. Ecosystem tokens with verified Solana mints (deduplicated against reviewed).
    let ecosystemCount = 0;
    for (const c of ecoList) {
      const solMint = byCoinId.get(c.id);
      if (solMint === undefined || seenMints.has(solMint)) continue;
      seenMints.add(solMint);
      ecosystemCount += 1;
      const venues = perpLookup(c.symbol, perpsMap);
      const maxPerpLeverage = perpLeverageLookup(c.symbol, perpLevMap);
      merged.push({
        mint: solMint,
        symbol: c.symbol,
        name: c.name,
        tier: "ecosystem",
        decimals: null,
        program: null,
        coingeckoId: c.id,
        logoUrl: c.logoUrl,
        priceUsd: c.priceUsd,
        change1hPct: c.change1hPct,
        change24hPct: c.change24hPct,
        change7dPct: c.change7dPct,
        marketCapUsd: c.marketCapUsd,
        marketCapRank: c.marketCapRank,
        volume24hUsd: c.volume24hUsd,
        high24hUsd: c.high24hUsd,
        low24hUsd: c.low24hUsd,
        sparkline7d: c.sparkline7d,
        hasPerp: venues.length > 0,
        maxPerpLeverage,
        perpVenues: venues,
      });
    }

    const usedCg = ecoList.length > 0 || revMarkets.size > 0;
    return {
      totalCount: merged.length,
      reviewedCount: reviewed.length,
      ecosystemCount,
      tokens: merged,
      observedAt: deps.clock.now(),
      source: usedCg ? "coingecko" : "catalog",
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
      const filtered = q === "" ? full.tokens : full.tokens.filter((t) => matchesQuery(t, q));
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
