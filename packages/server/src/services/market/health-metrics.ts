/**
 * Pure breadth, movers, watchlist signal badges, and benchmark assembly
 * for `GET /api/v1/market/health`. Zero synthetic metrics; missing values stay `null`.
 */
import type { DefiMarketData, TrendingCoin } from "@upb/coingecko/endpoints/intelligence";
import type {
  CategorySector,
  TrendingSolanaPool,
} from "@upb/coingecko/endpoints/intelligence-feed";
import type { CoinMarketItem } from "@upb/coingecko/endpoints/markets";
import type { TokenInfo } from "@upb/core/model/amount";
import { isStablecoinToken } from "./health-taxonomy";
import type {
  EnrichedHealthToken,
  HealthBenchmark,
  HealthBreadth,
  HealthMoverRow,
  HealthWatchItem,
} from "./health-types";

export function computeBreadth(tokens: readonly EnrichedHealthToken[]): HealthBreadth {
  let upCount = 0;
  let downCount = 0;
  let flatCount = 0;
  let nearAthCount = 0;
  let nearLowCount = 0;
  let bigGainersCount = 0;
  let bigLosersCount = 0;
  for (const t of tokens) {
    const chg = t.change24hPct;
    if (chg !== null) {
      if (chg > 0.05) upCount += 1;
      else if (chg < -0.05) downCount += 1;
      else flatCount += 1;
      if (chg >= 5) bigGainersCount += 1;
      if (chg <= -5) bigLosersCount += 1;
    }
    if (t.athChangePct !== null && t.athChangePct >= -10) nearAthCount += 1;
    if (
      t.priceUsd !== null &&
      t.low24hUsd !== null &&
      t.low24hUsd > 0 &&
      t.priceUsd <= t.low24hUsd * 1.1 &&
      chg !== null &&
      chg < 0
    ) {
      nearLowCount += 1;
    }
  }
  return {
    upCount,
    downCount,
    flatCount,
    totalCount: upCount + downCount + flatCount,
    nearAthCount,
    nearLowCount,
    bigGainersCount,
    bigLosersCount,
  };
}

function toMover(t: EnrichedHealthToken): HealthMoverRow {
  return {
    id: t.id,
    symbol: t.symbol,
    name: t.name,
    logoUrl: t.logoUrl,
    priceUsd: t.priceUsd,
    change24hPct: t.change24hPct,
    volume24hUsd: t.volume24hUsd,
    marketCapUsd: t.marketCapUsd,
    tradeHref: t.tradeHref,
    maxPerpLeverage: t.maxPerpLeverage,
  };
}

export function buildMovers(tokens: readonly EnrichedHealthToken[]): {
  gainers: HealthMoverRow[];
  losers: HealthMoverRow[];
  mostActive: HealthMoverRow[];
} {
  const nonStables = tokens.filter(
    (t) =>
      t.submarketId !== "stablecoins" &&
      t.industryId !== "stablecoins" &&
      !isStablecoinToken(t.symbol, t.name),
  );
  const pool = nonStables.length > 0 ? nonStables : tokens;

  const gainers = pool
    .filter((t) => t.change24hPct !== null && t.change24hPct > 0)
    .sort(
      (a, b) => (b.change24hPct ?? 0) - (a.change24hPct ?? 0) || a.symbol.localeCompare(b.symbol),
    )
    .slice(0, 8)
    .map(toMover);
  const losers = pool
    .filter((t) => t.change24hPct !== null && t.change24hPct < 0)
    .sort(
      (a, b) => (a.change24hPct ?? 0) - (b.change24hPct ?? 0) || a.symbol.localeCompare(b.symbol),
    )
    .slice(0, 8)
    .map(toMover);
  const mostActive = pool
    .filter((t) => t.volume24hUsd !== null && t.volume24hUsd > 0)
    .sort(
      (a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) || a.symbol.localeCompare(b.symbol),
    )
    .slice(0, 8)
    .map(toMover);
  return { gainers, losers, mostActive };
}

export function buildWatchlist(
  tokens: readonly EnrichedHealthToken[],
  trending: readonly TrendingCoin[],
  pools: readonly TrendingSolanaPool[],
): HealthWatchItem[] {
  const trendRank = new Map<string, number>();
  for (let i = 0; i < trending.length; i += 1) {
    const c = trending[i];
    if (c !== undefined) trendRank.set(c.id, i + 1);
  }
  const hotMints = new Set<string>();
  for (const p of pools) {
    if (p.baseTokenMint !== null) hotMints.add(p.baseTokenMint);
  }

  const scored: { score: number; item: HealthWatchItem }[] = [];
  for (const t of tokens) {
    const badges: string[] = [];
    let score = 0;
    const rank = trendRank.get(t.id);
    if (rank !== undefined) {
      badges.push(`Trending #${rank}`);
      score += 40 - rank;
    }
    if (t.solanaMint !== null && hotMints.has(t.solanaMint)) {
      badges.push("Hot pool");
      score += 22;
    }
    if (t.athChangePct !== null && t.athChangePct >= -10) {
      badges.push("Near ATH");
      score += 18;
    }
    if (
      t.priceUsd !== null &&
      t.high24hUsd !== null &&
      t.high24hUsd > 0 &&
      t.priceUsd >= t.high24hUsd * 0.985 &&
      (t.change24hPct ?? 0) > 1
    ) {
      badges.push("24h high");
      score += 12;
    }
    if (
      t.volume24hUsd !== null &&
      t.marketCapUsd !== null &&
      t.marketCapUsd >= 5_000_000 &&
      t.volume24hUsd / t.marketCapUsd >= 0.2
    ) {
      const pct = Math.min(999, Math.round((t.volume24hUsd / t.marketCapUsd) * 100));
      badges.push(`Vol/MCap ${pct}%`);
      score += 14 + Math.min(15, pct / 10);
    }
    if (badges.length === 0) continue;
    if (t.maxPerpLeverage !== null) score += 3;
    if (t.tradeHref !== null) score += 3;
    scored.push({
      score,
      item: {
        id: t.id,
        symbol: t.symbol,
        name: t.name,
        logoUrl: t.logoUrl,
        priceUsd: t.priceUsd,
        change24hPct: t.change24hPct,
        volume24hUsd: t.volume24hUsd,
        tradeHref: t.tradeHref,
        maxPerpLeverage: t.maxPerpLeverage,
        badges: badges.slice(0, 3),
      },
    });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((s) => s.item);
}

export function buildBenchmarks(
  tokenById: ReadonlyMap<string, EnrichedHealthToken>,
  benchMarkets: ReadonlyMap<string, CoinMarketItem> | null,
  defi: DefiMarketData | null,
  defiSector: CategorySector | undefined,
  reviewed: readonly TokenInfo[],
): HealthBenchmark[] {
  const entry = (
    id: string,
    symbol: string,
    name: string,
    fallbackSym: string,
  ): HealthBenchmark => {
    const live = tokenById.get(id);
    const m = benchMarkets?.get(id);
    const rev = reviewed.find((t) => t.symbol.toUpperCase() === fallbackSym.toUpperCase());
    return {
      id,
      symbol,
      name,
      priceUsd: live?.priceUsd ?? m?.priceUsd ?? null,
      change24hPct: live?.change24hPct ?? m?.change24hPct ?? null,
      tradeHref: rev !== undefined ? `/t/${encodeURIComponent(rev.symbol)}` : null,
    };
  };
  return [
    entry("bitcoin", "BTC", "Bitcoin", "cbBTC"),
    entry("ethereum", "ETH", "Ethereum", "ETH"),
    entry("solana", "SOL", "Solana", "SOL"),
    {
      id: "defi",
      symbol: "DeFi",
      name: "DeFi Market Cap",
      priceUsd: defi?.defiMarketCapUsd ?? defiSector?.marketCapUsd ?? null,
      change24hPct: defiSector?.change24hPct ?? null,
      tradeHref: null,
    },
  ];
}
