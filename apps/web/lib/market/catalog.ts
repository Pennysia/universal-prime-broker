/** Client-safe market catalog helpers: classification, formatting, and market analytics. */
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { LaunchpadToken } from "../../components/markets/types";
import type { TokenPerpsSummary } from "../perps/token-perps";
import {
  CATEGORY_BY_SYMBOL,
  categoryLabelOf,
  isDollarStable,
  NON_USD_STABLE_SYMBOLS,
  TOKEN_CATEGORIES,
  type TokenCategory,
  type TokenCategoryMeta,
  tokenCategory,
} from "./categories";

export {
  CATEGORY_BY_SYMBOL,
  isDollarStable,
  NON_USD_STABLE_SYMBOLS,
  TOKEN_CATEGORIES,
  type TokenCategory,
  type TokenCategoryMeta,
  tokenCategory,
};

export interface TokenMarketData {
  readonly mint: string;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly volumeChange24hPct?: number | null | undefined;
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly holders?: number | null | undefined;
  readonly liquidityUsd?: number | null | undefined;
  readonly buySharePct?: number | null | undefined;
  readonly buyVolume24hUsd?: number | null | undefined;
  readonly sellVolume24hUsd?: number | null | undefined;
  readonly sparkline7d: readonly number[] | null;
  readonly observedAt: number | null;
}

type OptMarketFields =
  | "mint"
  | "holders"
  | "liquidityUsd"
  | "buySharePct"
  | "buyVolume24hUsd"
  | "sellVolume24hUsd"
  | "volumeChange24hPct";

export interface EnrichedToken extends TokenInfo, Omit<TokenMarketData, OptMarketFields> {
  readonly category: TokenCategory;
  readonly categoryLabel: string;
  readonly volumeChange24hPct: number | null;
  readonly holders: number | null;
  readonly liquidityUsd: number | null;
  readonly buySharePct: number | null;
  readonly buyVolume24hUsd?: number | null;
  readonly sellVolume24hUsd?: number | null;
  readonly sparkline24h: readonly number[] | null;
  readonly verified?: boolean;
  readonly launchpad?: LaunchpadToken | null;
  readonly perps?: TokenPerpsSummary | null;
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
      volumeChange24hPct: market?.volumeChange24hPct ?? null,
      high24hUsd: market?.high24hUsd ?? null,
      low24hUsd: market?.low24hUsd ?? null,
      holders: market?.holders ?? null,
      liquidityUsd: market?.liquidityUsd ?? null,
      buySharePct: market?.buySharePct ?? null,
      buyVolume24hUsd: market?.buyVolume24hUsd ?? null,
      sellVolume24hUsd: market?.sellVolume24hUsd ?? null,
      sparkline7d,
      sparkline24h,
      observedAt: market?.observedAt ?? null,
      verified: true,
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

function formatScaled(n: number | null | undefined, prefix: string, countMode: boolean): string {
  if (!isFiniteNum(n)) return "—";
  const sign = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  for (const [divisor, suffix] of COMPACT_UNITS) {
    if (abs < divisor) continue;
    const scaled = abs / divisor;
    const digits = scaled >= 100 ? 0 : countMode || scaled >= 10 ? 1 : 2;
    return `${sign}${prefix}${scaled.toFixed(digits)}${suffix}`;
  }
  return countMode
    ? `${sign}${Math.round(abs).toLocaleString("en-US")}`
    : `${sign}${prefix}${abs.toFixed(abs >= 100 ? 0 : 2)}`;
}

/** Formats a large USD figure into compact notation ($1.42B, $84.2M, $320K). */
export const formatCompact = (n: number | null | undefined): string => formatScaled(n, "$", false);

/** Formats a non-currency count into compact notation (3.8M, 248K, 31.6K, 834, or —). */
export const formatCompactCount = (n: number | null | undefined): string =>
  formatScaled(n, "", true);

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
  const nums = values.filter(isFiniteNum);
  return nums.length > 0 ? nums.reduce((acc, v) => acc + v, 0) : null;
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
      const start = s[s.length - len] ?? 1;
      acc += (weights[m] ?? 0) * (((s[s.length - len + i] ?? start) / start) * 100);
    }
    return acc / weightSum;
  });
  return { change24h, spark24h, members };
}
