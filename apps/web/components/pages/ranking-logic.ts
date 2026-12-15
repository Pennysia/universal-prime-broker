/**
 * Pure ranking and price-change distribution selectors for `/ranking`.
 * Ranks tokens strictly within the active token category tab (`all` or any specific category).
 */
import type { EnrichedToken } from "../../lib/market/catalog";
import type { LaunchpadToken } from "../markets/types";
import type { HighlightFeedId } from "./ExploreFeedCards";
import { launchpadToEnrichedToken } from "./explore-launchpad";
import type { ExploreCategoryFilter } from "./explore-page-logic";

export interface RankingCardSpec {
  readonly id: HighlightFeedId;
  readonly title: string;
  readonly metricHead: string;
  readonly iconPath: string;
  readonly iconClass: "icoTrending" | "icoGainers" | "icoLosers" | "icoNew";
}

export const RANKING_CARDS: readonly RankingCardSpec[] = [
  {
    id: "trending",
    title: "Trending",
    metricHead: "24h Vol",
    iconPath:
      "M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z",
    iconClass: "icoTrending",
  },
  {
    id: "gainers",
    title: "Top Gainers",
    metricHead: "24h Change",
    iconPath: "M16 6l2.3 2.3-4.9 4.9-4-4L2 16.6 3.4 18l6-6 4 4 6.3-6.3L22 12V6z",
    iconClass: "icoGainers",
  },
  {
    id: "losers",
    title: "Top Losers",
    metricHead: "24h Change",
    iconPath: "M16 18l2.3-2.3-4.9-4.9-4 4L2 7.4 3.4 6l6 6 4-4 6.3 6.3L22 12v6z",
    iconClass: "icoLosers",
  },
  {
    id: "new",
    title: "Newly Listed",
    metricHead: "Holders · Liq",
    iconPath: "M12 2.5 14.4 9l6.6 2.4-6.6 2.4L12 20.5l-2.4-6.7L3 11.4 9.6 9 12 2.5z",
    iconClass: "icoNew",
  },
];

function desc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function asc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Filters catalog tokens by the selected category tab and optional Verified-only flag. */
export function filterCatalogForRanking(
  tokens: readonly EnrichedToken[],
  category: ExploreCategoryFilter,
  verifiedOnly: boolean,
): EnrichedToken[] {
  return tokens.filter((t) => {
    if (verifiedOnly && t.verified === false) return false;
    if (category !== "all" && t.category !== category) return false;
    return true;
  });
}

/** Selects the top `limit` (default 10) tokens for a ranking card scoped to `category`. */
export function selectRankingTokens(
  feed: HighlightFeedId,
  reviewed: readonly EnrichedToken[],
  launchpad: readonly LaunchpadToken[],
  reviewedByMint: ReadonlyMap<string, EnrichedToken>,
  category: ExploreCategoryFilter,
  verifiedOnly: boolean,
  limit = 10,
): EnrichedToken[] {
  if (feed === "new") {
    const items = launchpad.map((t) => launchpadToEnrichedToken(t, reviewedByMint));
    return filterCatalogForRanking(items, category, verifiedOnly).slice(0, limit);
  }

  const scoped = filterCatalogForRanking(reviewed, category, verifiedOnly);
  // On the "All" tab, keep stablecoins out of momentum/volume highlights; on "Stablecoin", rank them directly.
  const pool =
    category === "all"
      ? (() => {
          const nonStables = scoped.filter((t) => t.category !== "stable");
          return nonStables.length > 0 ? nonStables : scoped;
        })()
      : scoped;

  if (feed === "trending") {
    return [...pool]
      .sort(
        (a, b) =>
          desc(a.volume24hUsd, b.volume24hUsd) ||
          desc(a.marketCapUsd, b.marketCapUsd) ||
          a.symbol.localeCompare(b.symbol),
      )
      .slice(0, limit);
  }

  if (feed === "gainers") {
    const pos = pool.filter((t) => t.change24hPct !== null && t.change24hPct > 0);
    const list = pos.length > 0 ? pos : pool;
    return [...list]
      .sort(
        (a, b) =>
          desc(a.change24hPct, b.change24hPct) ||
          desc(a.volume24hUsd, b.volume24hUsd) ||
          a.symbol.localeCompare(b.symbol),
      )
      .slice(0, limit);
  }

  const neg = pool.filter((t) => t.change24hPct !== null && t.change24hPct < 0);
  const list = neg.length > 0 ? neg : pool;
  return [...list]
    .sort(
      (a, b) =>
        asc(a.change24hPct, b.change24hPct) ||
        desc(a.volume24hUsd, b.volume24hUsd) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, limit);
}

export interface PriceDistBucket {
  readonly label: string;
  readonly count: number;
  readonly tone: "up" | "flat" | "down";
}

export interface PriceDistribution {
  readonly buckets: readonly PriceDistBucket[];
  readonly upCount: number;
  readonly downCount: number;
  readonly maxCount: number;
}

const BUCKET_SPECS: readonly {
  readonly label: string;
  readonly tone: "up" | "flat" | "down";
  readonly match: (pct: number) => boolean;
}[] = [
  { label: ">10%", tone: "up", match: (p) => p > 10 },
  { label: "7–10%", tone: "up", match: (p) => p > 7 && p <= 10 },
  { label: "5–7%", tone: "up", match: (p) => p > 5 && p <= 7 },
  { label: "3–5%", tone: "up", match: (p) => p > 3 && p <= 5 },
  { label: "0–3%", tone: "up", match: (p) => p > 0.05 && p <= 3 },
  { label: "0%", tone: "flat", match: (p) => p >= -0.05 && p <= 0.05 },
  { label: "0–3%", tone: "down", match: (p) => p < -0.05 && p >= -3 },
  { label: "3–5%", tone: "down", match: (p) => p < -3 && p >= -5 },
  { label: "5–7%", tone: "down", match: (p) => p < -5 && p >= -7 },
  { label: "7–10%", tone: "down", match: (p) => p < -7 && p >= -10 },
  { label: "<-10%", tone: "down", match: (p) => p < -10 },
];

/** Buckets 24h % changes for the active category into an 11-bar distribution chart. */
export function buildPriceDistribution(tokens: readonly EnrichedToken[]): PriceDistribution {
  const counts = BUCKET_SPECS.map(() => 0);
  let upCount = 0;
  let downCount = 0;
  for (const t of tokens) {
    const p = t.change24hPct;
    if (p === null || !Number.isFinite(p)) continue;
    if (p > 0.05) upCount++;
    else if (p < -0.05) downCount++;
    const idx = BUCKET_SPECS.findIndex((b) => b.match(p));
    if (idx >= 0) counts[idx] = (counts[idx] ?? 0) + 1;
  }
  const buckets: PriceDistBucket[] = BUCKET_SPECS.map((spec, i) => ({
    label: spec.label,
    count: counts[i] ?? 0,
    tone: spec.tone,
  }));
  const maxCount = Math.max(1, ...counts);
  return { buckets, upCount, downCount, maxCount };
}
