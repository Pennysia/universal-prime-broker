/**
 * Market intelligence aggregator (`GET /api/v1/market/intelligence`).
 * Combines live CoinGecko global macro, DeFi, SOL sentiment, top gainers/losers, trending
 * coins/categories, trending Solana pools, prioritized sectors, and crypto news.
 * Fails closed per sub-section (null / [] on individual failure), cached in-memory SWR <= 24 h.
 */
import type {
  DefiMarketData,
  GlobalMarketData,
  MarketMover,
  TrendingCategory,
  TrendingCoin,
} from "@upb/coingecko/endpoints/intelligence";
import type {
  CategorySector,
  NewsArticle,
  TrendingSolanaPool,
} from "@upb/coingecko/endpoints/intelligence-feed";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import { createFearGreedLoader, type FearGreedData } from "./fear-greed";

const INTEL_FRESH_MS = 60_000;
const INTEL_STALE_MS = 5 * 60_000;
const MAX_SECTORS = 12;
const MAX_NEWS = 10;
const MAX_ARTICLES = 8;

const PRIORITY_SECTOR_IDS: readonly string[] = [
  "solana-ecosystem",
  "solana-meme-coins",
  "decentralized-finance-defi",
  "liquid-staking-tokens",
  "stablecoins",
  "real-world-assets-rwa",
  "artificial-intelligence",
];

export interface EnrichedMarketMover extends MarketMover {
  readonly solanaMint: string | null;
  readonly reviewedSymbol: string | null;
}

export interface EnrichedTrendingCoin extends TrendingCoin {
  readonly solanaMint: string | null;
  readonly reviewedSymbol: string | null;
}

type SentimentSplit = { readonly upPct: number | null; readonly downPct: number | null };

export interface MarketIntelligenceResponse {
  readonly global: GlobalMarketData | null;
  readonly defi: DefiMarketData | null;
  readonly fearGreed: FearGreedData | null;
  readonly cryptoSentiment: SentimentSplit | null;
  readonly solSentiment: SentimentSplit | null;
  readonly gainers: readonly EnrichedMarketMover[];
  readonly losers: readonly EnrichedMarketMover[];
  readonly trending: {
    readonly coins: readonly EnrichedTrendingCoin[];
    readonly categories: readonly TrendingCategory[];
  } | null;
  readonly trendingPools: readonly TrendingSolanaPool[];
  readonly sectors: readonly CategorySector[];
  readonly news: readonly NewsArticle[];
  readonly articles: readonly NewsArticle[];
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | null;
}

export interface IntelligenceLoaderDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      | "globalMarket"
      | "defiMarket"
      | "trending"
      | "topMovers"
      | "categories"
      | "news"
      | "guides"
      | "trendingSolanaPools"
      | "coinProfile"
      | "solanaPlatformIndex"
    >
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly fetch?: typeof globalThis.fetch;
}

export interface IntelligenceLoader {
  load(): Promise<MarketIntelligenceResponse>;
}

function selectSectors(all: readonly CategorySector[]): CategorySector[] {
  const byId = new Map<string, CategorySector>();
  for (const s of all) byId.set(s.id, s);
  const picked: CategorySector[] = [];
  const seen = new Set<string>();
  for (const id of PRIORITY_SECTOR_IDS) {
    const match = byId.get(id);
    if (match !== undefined) {
      picked.push(match);
      seen.add(id);
    }
  }
  const rest = all
    .filter((s) => !seen.has(s.id) && (s.marketCapUsd ?? 0) >= 50_000_000)
    .sort((a, b) => (b.change24hPct ?? -999) - (a.change24hPct ?? -999));
  for (const s of rest) {
    if (picked.length >= MAX_SECTORS) break;
    picked.push(s);
    seen.add(s.id);
  }
  if (picked.length < MAX_SECTORS) {
    for (const s of all) {
      if (picked.length >= MAX_SECTORS) break;
      if (!seen.has(s.id)) picked.push(s);
    }
  }
  return picked;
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

function computeCryptoSentiment(
  entries: readonly (readonly [number | null, number | null])[],
): { readonly upPct: number; readonly downPct: number } | null {
  let wSum = 0;
  let wTotal = 0;
  let eqSum = 0;
  let eqCount = 0;
  for (const [up, weight] of entries) {
    if (up === null || !Number.isFinite(up)) continue;
    eqSum += up;
    eqCount += 1;
    if (weight !== null && Number.isFinite(weight) && weight > 0) {
      wSum += up * weight;
      wTotal += weight;
    }
  }
  if (eqCount === 0) return null;
  const raw = wTotal > 0 ? wSum / wTotal : eqSum / eqCount;
  const upPct = Math.round(raw * 100) / 100;
  const downPct = Math.round((100 - upPct) * 100) / 100;
  return { upPct, downPct };
}

export function createIntelligenceLoader(deps: IntelligenceLoaderDeps): IntelligenceLoader {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const reviewedByCgId = new Map<string, TokenInfo>();
  for (const t of tokens) {
    if (t.coingeckoId !== null) reviewedByCgId.set(t.coingeckoId, t);
  }

  const swr = deps.cache.create<MarketIntelligenceResponse>("market.intelligence", {
    freshMs: INTEL_FRESH_MS,
    staleMs: INTEL_STALE_MS,
    maxEntries: 2,
  });
  const fearGreedLoader =
    deps.fetch !== undefined
      ? createFearGreedLoader({ fetch: deps.fetch, cache: deps.cache, clock: deps.clock })
      : null;

  async function build(): Promise<MarketIntelligenceResponse> {
    const cg = deps.coingecko;
    const callCg = <T>(
      fn:
        | ((priority: "interactive") => Promise<{ ok: true; value: T } | { ok: false }>)
        | undefined,
    ) => safe(fn ? () => fn("interactive") : undefined);
    const profileFn = cg.coinProfile;
    const callProfile = (id: string) =>
      safe(profileFn ? () => profileFn(id, "interactive") : undefined);

    const [
      global,
      defi,
      solProfile,
      btcProfile,
      ethProfile,
      movers,
      trending,
      pools,
      cats,
      news,
      guides,
      platforms,
      fearGreed,
    ] = await Promise.all([
      callCg(cg.globalMarket),
      callCg(cg.defiMarket),
      callProfile("solana"),
      callProfile("bitcoin"),
      callProfile("ethereum"),
      callCg(cg.topMovers),
      callCg(cg.trending),
      callCg(cg.trendingSolanaPools),
      callCg(cg.categories),
      callCg(cg.news),
      callCg(cg.guides),
      callCg(cg.solanaPlatformIndex),
      fearGreedLoader !== null ? fearGreedLoader.load().catch(() => null) : Promise.resolve(null),
    ]);

    const enrich = (id: string) => {
      const rev = reviewedByCgId.get(id);
      return {
        solanaMint: rev?.mint ?? platforms?.byCoinId.get(id) ?? null,
        reviewedSymbol: rev?.symbol ?? null,
      };
    };

    const gainers: EnrichedMarketMover[] = (movers?.gainers ?? []).map((m) => ({
      ...m,
      ...enrich(m.id),
    }));
    const losers: EnrichedMarketMover[] = (movers?.losers ?? []).map((m) => ({
      ...m,
      ...enrich(m.id),
    }));
    const enrichedTrending = trending
      ? {
          coins: trending.coins.map((c) => ({ ...c, ...enrich(c.id) })),
          categories: trending.categories,
        }
      : null;
    const solSentiment =
      solProfile !== null &&
      (solProfile.sentimentUpPct !== null || solProfile.sentimentDownPct !== null)
        ? { upPct: solProfile.sentimentUpPct, downPct: solProfile.sentimentDownPct }
        : null;
    const cryptoSentiment = computeCryptoSentiment([
      [btcProfile?.sentimentUpPct ?? null, global?.btcDominancePct ?? null],
      [ethProfile?.sentimentUpPct ?? null, global?.ethDominancePct ?? null],
      [solProfile?.sentimentUpPct ?? null, global?.solDominancePct ?? null],
    ]);
    const sectors = cats !== null ? selectSectors(cats) : [];
    const newsItems = (news ?? []).slice(0, MAX_NEWS);
    const featuredArticles = (guides ?? []).slice(0, MAX_ARTICLES);
    const trendingPools = pools ?? [];

    const hasAny =
      global !== null ||
      defi !== null ||
      cryptoSentiment !== null ||
      solSentiment !== null ||
      gainers.length > 0 ||
      losers.length > 0 ||
      enrichedTrending !== null ||
      trendingPools.length > 0 ||
      sectors.length > 0 ||
      newsItems.length > 0 ||
      featuredArticles.length > 0;

    return {
      global,
      defi,
      fearGreed,
      cryptoSentiment,
      solSentiment,
      gainers,
      losers,
      trending: enrichedTrending,
      trendingPools,
      sectors,
      news: newsItems,
      articles: featuredArticles,
      observedAt: deps.clock.now(),
      source: hasAny ? "coingecko" : null,
    };
  }

  return {
    async load() {
      const res = await swr.get("intel", () => build());
      if (res.source === null) swr.delete("intel");
      return res;
    },
  };
}
