/**
 * 4-Level Market Health aggregator (`GET /api/v1/market/health`).
 * Supports `scope=global|solana|rwa`, macro `industry`, and CoinGecko `submarket` drill-downs.
 * Zero synthesized numbers; bounded category fanout (concurrency <= 4); memory-only SWR <= 24 h.
 */
import type { CategoryMarketCoin } from "@upb/coingecko/endpoints/market-health";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import {
  buildTradeLookup,
  enrichCategoryCoin,
  enrichUniverseToken,
  resolveCategorySlices,
  toMapGroup,
} from "./health-enrich";
import { buildBenchmarks, buildMovers, buildWatchlist, computeBreadth } from "./health-metrics";
import {
  buildIndustriesAndSectors,
  classifySolanaSubmarket,
  humanizeSlug,
  isStockLikeSymbol,
  type SliceDef,
  SOLANA_SUBMARKETS,
  sectorsFromGroups,
} from "./health-taxonomy";
import type {
  EnrichedHealthToken,
  HealthMapGroup,
  HealthSectorRow,
  MarketHealthScope,
  MarketHealthWire,
} from "./health-types";
import type { UniverseLoader } from "./universe";

const HEALTH_FRESH_MS = 90_000;
const HEALTH_STALE_MS = 15 * 60_000;
const HEALTH_BUILD_TIMEOUT_MS = 10_500;
const MAX_CONCURRENCY = 4;
const SOLANA_SUB_IDS = new Set(SOLANA_SUBMARKETS.map((s) => s.categoryId));

export interface MarketHealthQuery {
  readonly scope: MarketHealthScope;
  readonly industry: string | null;
  readonly submarket: string | null;
}

export interface MarketHealthLoaderDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      | "coinMarkets"
      | "categoryMarkets"
      | "globalMarket"
      | "defiMarket"
      | "categories"
      | "trending"
      | "topMovers"
      | "trendingSolanaPools"
    >
  >;
  readonly universe: UniverseLoader;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export interface MarketHealthLoader {
  load(query: MarketHealthQuery, signal?: AbortSignal): Promise<MarketHealthWire>;
}

async function safe<T>(
  fn: (() => Promise<{ ok: true; value: T } | { ok: false }>) | undefined,
): Promise<T | null> {
  if (fn === undefined) return null;
  try {
    const res = await fn();
    return res.ok ? res.value : null;
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      const item = items[idx];
      if (item !== undefined) results[idx] = await worker(item);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createMarketHealthLoader(deps: MarketHealthLoaderDeps): MarketHealthLoader {
  const reviewed = deps.tokens ?? REVIEWED_TOKENS;
  const swr = deps.cache.create<MarketHealthWire>("market.health", {
    freshMs: HEALTH_FRESH_MS,
    staleMs: HEALTH_STALE_MS,
    maxEntries: 24,
  });

  async function build(query: MarketHealthQuery, signal?: AbortSignal): Promise<MarketHealthWire> {
    const cg = deps.coingecko;
    const callInteractive = <T>(
      loader:
        | ((priority: "interactive") => Promise<{ ok: true; value: T } | { ok: false }>)
        | undefined,
    ) => (loader ? safe(() => loader("interactive")) : Promise.resolve(null));
    const fetchCat = async (
      category: string,
      perPage = 60,
    ): Promise<readonly CategoryMarketCoin[]> => {
      const loader = cg.categoryMarkets;
      if (loader === undefined) return [];
      return (await safe(() => loader({ category, perPage }, "interactive"))) ?? [];
    };

    const isSolanaBucketMode =
      query.scope === "solana" && (query.submarket === null || SOLANA_SUB_IDS.has(query.submarket));
    const preResolved = isSolanaBucketMode
      ? null
      : resolveCategorySlices(query.scope, query.industry, query.submarket, new Map());

    // Fetch category slices in parallel with macro/universe reads to eliminate the cold waterfall.
    const [global, defi, cats, trending, pools, universe, ecoCoins, prefetchedSlices] =
      await Promise.all([
        callInteractive(cg.globalMarket),
        callInteractive(cg.defiMarket),
        callInteractive(cg.categories),
        callInteractive(cg.trending),
        callInteractive(cg.trendingSolanaPools),
        deps.universe.load({ limit: 1000, ...(signal ? { signal } : {}) }).catch(() => null),
        isSolanaBucketMode
          ? fetchCat("solana-ecosystem", 100)
          : Promise.resolve<readonly CategoryMarketCoin[]>([]),
        preResolved !== null
          ? mapWithConcurrency(preResolved.slices, MAX_CONCURRENCY, async (slice) => ({
              slice,
              coins: await fetchCat(slice.categoryId, preResolved.slices.length === 1 ? 80 : 40),
            }))
          : Promise.resolve<
              { readonly slice: SliceDef; readonly coins: readonly CategoryMarketCoin[] }[]
            >([]),
      ]);

    const universeTokens = universe?.tokens ?? [];
    const lookup = buildTradeLookup(universeTokens);
    const catById = new Map((cats ?? []).map((c) => [c.id, c]));

    const groups: HealthMapGroup[] = [];
    const activeTokens: EnrichedHealthToken[] = [];
    let submarketName: string | null = null;
    let scopedSectors: HealthSectorRow[] | null = null;

    if (isSolanaBucketMode) {
      const athById = new Map(ecoCoins.map((c) => [c.id, c.athChangePct]));
      const allBuckets = new Map<string, { slice: SliceDef; list: EnrichedHealthToken[] }>();
      for (const s of SOLANA_SUBMARKETS) allBuckets.set(s.categoryId, { slice: s, list: [] });
      for (const u of universeTokens) {
        if ((u.marketCapUsd ?? 0) <= 0 && (u.volume24hUsd ?? 0) <= 0) continue;
        const slice = classifySolanaSubmarket(u.symbol, u.name);
        allBuckets.get(slice.categoryId)?.list.push(enrichUniverseToken(u, slice, athById));
      }
      const allSolanaGroups: HealthMapGroup[] = [];
      for (const { slice, list } of allBuckets.values()) {
        if (list.length === 0) continue;
        const group = toMapGroup(slice, list);
        allSolanaGroups.push(group);
        const matchesSub = query.submarket === null || slice.categoryId === query.submarket;
        const matchesInd = query.industry === null || slice.industryId === query.industry;
        if (matchesSub && matchesInd) {
          groups.push(group);
          activeTokens.push(...list);
        }
      }
      allSolanaGroups.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
      scopedSectors = sectorsFromGroups(allSolanaGroups);
      if (query.submarket !== null) {
        submarketName =
          SOLANA_SUBMARKETS.find((s) => s.categoryId === query.submarket)?.name ??
          humanizeSlug(query.submarket);
      }
    } else {
      const resolved = resolveCategorySlices(query.scope, query.industry, query.submarket, catById);
      submarketName = resolved.submarketName;
      const namedSliceById = new Map(resolved.slices.map((s) => [s.categoryId, s]));
      const seenIds = new Set<string>();
      for (const { slice: rawSlice, coins } of prefetchedSlices) {
        const slice = namedSliceById.get(rawSlice.categoryId) ?? rawSlice;
        const list: EnrichedHealthToken[] = [];
        for (const coin of coins) {
          if (seenIds.has(coin.id)) continue;
          seenIds.add(coin.id);
          const enriched = enrichCategoryCoin(coin, slice, lookup);
          list.push(enriched);
          activeTokens.push(enriched);
        }
        if (slice.categoryId === "tokenized-stock") {
          for (const u of universeTokens) {
            if (!isStockLikeSymbol(u.symbol)) continue;
            const id = u.coingeckoId ?? u.mint;
            if (seenIds.has(id)) continue;
            seenIds.add(id);
            const enriched = enrichUniverseToken(u, slice, new Map());
            list.push(enriched);
            activeTokens.push(enriched);
          }
        }
        if (list.length > 0) groups.push(toMapGroup(slice, list));
      }
    }

    groups.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
    const tokenById = new Map(activeTokens.map((t) => [t.id, t]));
    const missingBench = ["bitcoin", "ethereum", "solana"].filter((id) => !tokenById.has(id));
    const coinMarkets = cg.coinMarkets;
    const benchMarkets =
      missingBench.length > 0 && coinMarkets !== undefined
        ? await safe(() => coinMarkets(missingBench, "interactive"))
        : null;

    const { industries, sectors: globalSectors } = buildIndustriesAndSectors(cats ?? []);
    const { gainers, losers, mostActive } = buildMovers(activeTokens);
    const hasAny =
      global !== null || defi !== null || (cats?.length ?? 0) > 0 || activeTokens.length > 0;

    return {
      scope: query.scope,
      industry: query.industry,
      submarket: query.submarket,
      submarketName,
      observedAt: deps.clock.now(),
      source: hasAny ? "coingecko" : null,
      macro: {
        totalMarketCapUsd: global?.totalMarketCapUsd ?? null,
        totalVolume24hUsd: global?.totalVolume24hUsd ?? null,
        marketCapChange24hPct: global?.marketCapChange24hPct ?? null,
        btcDominancePct: global?.btcDominancePct ?? null,
        ethDominancePct: global?.ethDominancePct ?? null,
        solDominancePct: global?.solDominancePct ?? null,
        activeCryptocurrencies: global?.activeCryptocurrencies ?? null,
        defiMarketCapUsd: defi?.defiMarketCapUsd ?? null,
        defiDominancePct: defi?.defiDominancePct ?? null,
      },
      benchmarks: buildBenchmarks(
        tokenById,
        benchMarkets,
        defi,
        catById.get("decentralized-finance-defi"),
        reviewed,
      ),
      industries,
      sectors: scopedSectors ?? globalSectors,
      breadth: computeBreadth(activeTokens),
      mapGroups: groups,
      watchlist: buildWatchlist(activeTokens, trending?.coins ?? [], pools ?? []),
      gainers,
      losers,
      mostActive,
    };
  }

  return {
    async load(query) {
      const key = `${query.scope}|${query.industry ?? ""}|${query.submarket ?? ""}`;
      // Never tie the shared SWR flight to one caller's abort signal; bound internally instead.
      const res = await swr.get(key, async (sig) => {
        const controller = new AbortController();
        let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
        try {
          return await new Promise<MarketHealthWire>((resolve, reject) => {
            timer = globalThis.setTimeout(() => {
              controller.abort();
              reject(new Error("market health build timeout"));
            }, HEALTH_BUILD_TIMEOUT_MS);
            build(query, AbortSignal.any([sig, controller.signal])).then(resolve, reject);
          });
        } finally {
          if (timer !== null) globalThis.clearTimeout(timer);
        }
      });
      if (res.source === null) swr.delete(key);
      return res;
    },
  };
}
