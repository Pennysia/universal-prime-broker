/**
 * Client-safe market catalog helpers: token classification, display formatting, and pure
 * market analytics over reviewed tokens paired with live market snapshots.
 */

import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export interface TokenMarketData {
  readonly mint: string;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly sparkline7d: readonly number[] | null;
  readonly observedAt: number | null;
}

export type TokenCategory = "token" | "stable" | "meme" | "lst";

export interface TokenCategoryMeta {
  readonly id: TokenCategory;
  readonly slug: string;
  readonly label: string;
  readonly about: string;
}

export const TOKEN_CATEGORIES: readonly TokenCategoryMeta[] = [
  {
    id: "token",
    slug: "tokens",
    label: "Tokens",
    about: "Core Solana ecosystem, DeFi, and infrastructure tokens.",
  },
  {
    id: "stable",
    slug: "stablecoins",
    label: "Stablecoins",
    about: "Dollar-pegged tokens used for settlement and quoting.",
  },
  {
    id: "meme",
    slug: "memes",
    label: "Memes",
    about: "Community-driven tokens with high spot turnover.",
  },
  {
    id: "lst",
    slug: "liquid-staking",
    label: "Liquid Staking",
    about: "Liquid staked SOL tokens accruing staking yield.",
  },
];

const CATEGORY_BY_SYMBOL: Readonly<Record<string, TokenCategory>> = {
  SOL: "token",
  JUP: "token",
  JTO: "token",
  PYTH: "token",
  RAY: "token",
  USDC: "stable",
  USDT: "stable",
  BONK: "meme",
  WIF: "meme",
  MSOL: "lst",
};

/** Classifies a token symbol into its Pennysia market category. */
export const tokenCategory = (symbol: string): TokenCategory =>
  CATEGORY_BY_SYMBOL[symbol.toUpperCase()] ?? "token";

const categoryLabelOf = (id: TokenCategory): string =>
  TOKEN_CATEGORIES.find((c) => c.id === id)?.label ?? "Tokens";

export interface EnrichedToken extends TokenInfo, Omit<TokenMarketData, "mint"> {
  readonly category: TokenCategory;
  readonly categoryLabel: string;
  readonly sparkline24h: readonly number[] | null;
}

type MarketLookup =
  | ReadonlyMap<string, TokenMarketData>
  | ReadonlyMap<Mint, TokenMarketData>
  | Readonly<Record<string, TokenMarketData>>
  | readonly TokenMarketData[]
  | null
  | undefined;

function toMarketMap(input: MarketLookup): ReadonlyMap<string, TokenMarketData> | null {
  if (!input) return null;
  if (input instanceof Map) return input as ReadonlyMap<string, TokenMarketData>;
  if (Array.isArray(input)) return new Map(input.map((row) => [row.mint, row]));
  return new Map(Object.entries(input as Record<string, TokenMarketData>));
}

/** Joins reviewed token metadata with market snapshots without synthesizing missing fields. */
export function enrichTokens(
  tokens: readonly TokenInfo[] = REVIEWED_TOKENS,
  marketMap?: MarketLookup,
): EnrichedToken[] {
  const byMint = toMarketMap(marketMap);
  return tokens.map((token) => {
    const market = byMint?.get(token.mint);
    const category = tokenCategory(token.symbol);
    const sparkline7d = market?.sparkline7d ?? null;
    const sparkline24h = sparkline7d && sparkline7d.length >= 25 ? sparkline7d.slice(-25) : null;
    return {
      ...token,
      category,
      categoryLabel: categoryLabelOf(category),
      priceUsd: market?.priceUsd ?? null,
      change1hPct: market?.change1hPct ?? null,
      change24hPct: market?.change24hPct ?? null,
      change7dPct: market?.change7dPct ?? null,
      marketCapUsd: market?.marketCapUsd ?? null,
      volume24hUsd: market?.volume24hUsd ?? null,
      high24hUsd: market?.high24hUsd ?? null,
      low24hUsd: market?.low24hUsd ?? null,
      sparkline7d,
      sparkline24h,
      observedAt: market?.observedAt ?? null,
    };
  });
}

const isFiniteNum = (n: number | null | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n);

/** Formats a USD price, preserving precision for sub-cent tokens like BONK. */
export function formatUsd(n: number | null | undefined): string {
  if (!isFiniteNum(n)) return "—";
  const sign = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  if (abs === 0) return "$0.00";
  if (abs >= 1000)
    return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  if (abs >= 0.01) return `${sign}$${abs.toFixed(4)}`;
  if (abs >= 0.0001) return `${sign}$${abs.toFixed(6)}`;
  if (abs >= 0.000001) return `${sign}$${abs.toFixed(8)}`;
  return `${sign}$${abs.toPrecision(4)}`;
}

const COMPACT_UNITS: readonly (readonly [number, string])[] = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

/** Formats a large USD figure into compact notation ($1.42B, $84.2M, $320K). */
export function formatCompact(n: number | null | undefined): string {
  if (!isFiniteNum(n)) return "—";
  const sign = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  for (const [divisor, suffix] of COMPACT_UNITS) {
    if (abs < divisor) continue;
    const scaled = abs / divisor;
    return `${sign}$${scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)}${suffix}`;
  }
  return `${sign}$${abs.toFixed(abs >= 100 ? 0 : 2)}`;
}

/** Formats a signed percentage change (+4.21%, -1.08%, 0.00%, or —). */
export function formatPct(n: number | null | undefined): string {
  if (!isFiniteNum(n)) return "—";
  if (Math.round(n * 100) === 0) return "0.00%";
  return `${n > 0 ? "+" : "-"}${Math.abs(n).toFixed(2)}%`;
}

export type BreadthMark = "up" | "down" | "flat";

export interface MarketPulse {
  readonly totalMarketCap: number | null;
  readonly totalVolume24h: number | null;
  readonly weightedChange24h: number | null;
  readonly upCount: number;
  readonly downCount: number;
  readonly marks: readonly BreadthMark[];
}

function weightedAverageChange(tokens: readonly EnrichedToken[]): number | null {
  let weightedSum = 0;
  let weightTotal = 0;
  let equalSum = 0;
  let equalCount = 0;
  for (const token of tokens) {
    if (!isFiniteNum(token.change24hPct)) continue;
    equalSum += token.change24hPct;
    equalCount += 1;
    if (isFiniteNum(token.marketCapUsd) && token.marketCapUsd > 0) {
      weightedSum += token.change24hPct * token.marketCapUsd;
      weightTotal += token.marketCapUsd;
    }
  }
  if (weightTotal > 0) return weightedSum / weightTotal;
  return equalCount > 0 ? equalSum / equalCount : null;
}

function sumFinite(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (!isFiniteNum(v)) continue;
    sum += v;
    count += 1;
  }
  return count > 0 ? sum : null;
}

/** Summarizes market cap, 24h volume, and non-stable breadth across a token set. */
export function marketPulse(tokens: readonly EnrichedToken[]): MarketPulse {
  const nonStables = tokens.filter((t) => t.category !== "stable");
  let upCount = 0;
  let downCount = 0;
  let flatCount = 0;
  for (const t of nonStables) {
    if (!isFiniteNum(t.change24hPct) || t.change24hPct === 0) flatCount += 1;
    else if (t.change24hPct > 0) upCount += 1;
    else downCount += 1;
  }
  return {
    totalMarketCap: sumFinite(tokens.map((t) => t.marketCapUsd)),
    totalVolume24h: sumFinite(tokens.map((t) => t.volume24hUsd)),
    weightedChange24h: weightedAverageChange(nonStables),
    upCount,
    downCount,
    marks: [
      ...Array.from({ length: upCount }, (): BreadthMark => "up"),
      ...Array.from({ length: flatCount }, (): BreadthMark => "flat"),
      ...Array.from({ length: downCount }, (): BreadthMark => "down"),
    ],
  };
}

export interface BiggestMovers {
  readonly up: readonly EnrichedToken[];
  readonly down: readonly EnrichedToken[];
}

/** Splits non-stable tokens with known 24h changes into gainers and losers. */
export function biggestMovers(tokens: readonly EnrichedToken[]): BiggestMovers {
  const nonStables = tokens.filter(
    (t): t is EnrichedToken & { readonly change24hPct: number } =>
      t.category !== "stable" && isFiniteNum(t.change24hPct),
  );
  return {
    up: nonStables
      .filter((t) => t.change24hPct > 0)
      .sort((a, b) => b.change24hPct - a.change24hPct),
    down: nonStables
      .filter((t) => t.change24hPct < 0)
      .sort((a, b) => a.change24hPct - b.change24hPct),
  };
}

export interface CategoryIndex {
  readonly change24h: number | null;
  readonly spark24h: readonly number[] | null;
  readonly members: readonly EnrichedToken[];
}

/** Computes a market-cap weighted rebased 24h index for a single token category. */
export function categoryIndex(
  tokens: readonly EnrichedToken[],
  category: TokenCategory,
): CategoryIndex {
  const members = tokens.filter((t) => t.category === category);
  const change24h = weightedAverageChange(members);
  const withSpark = members.filter((t): t is EnrichedToken & { sparkline24h: number[] } => {
    const s = t.sparkline24h;
    return s !== null && s.length >= 2 && isFiniteNum(s[0]) && s[0] > 0;
  });
  if (withSpark.length === 0) return { change24h, spark24h: null, members };

  const weighted = withSpark.filter((t) => isFiniteNum(t.marketCapUsd) && t.marketCapUsd > 0);
  const active = weighted.length > 0 ? weighted : withSpark;
  const len = Math.min(...active.map((t) => t.sparkline24h.length));
  const weights = active.map((t) =>
    weighted.length > 0 && isFiniteNum(t.marketCapUsd) ? t.marketCapUsd : 1,
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  const spark24h = Array.from({ length: len }, (_, i) => {
    let acc = 0;
    for (let m = 0; m < active.length; m++) {
      const s = active[m]?.sparkline24h;
      if (!s) continue;
      const offset = s.length - len;
      const start = s[offset] ?? 1;
      acc += (weights[m] ?? 0) * (((s[offset + i] ?? start) / start) * 100);
    }
    return acc / weightSum;
  });
  return { change24h, spark24h, members };
}
