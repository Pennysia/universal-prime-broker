/**
 * Pure column-sorting helpers for the 12-column `TokenList` table, supporting both
 * reviewed numeric USD prices and bigint-exact launchpad decimal-string prices.
 */
import type { EnrichedToken } from "../../lib/market/catalog";
import { scoreEnrichedToken, tokenAgeHours } from "../../lib/market/token-score";
import { compareLaunchpadPrices } from "../pages/explore-launchpad";

export type ListSortKey =
  | "score"
  | "price"
  | "change24h"
  | "marketCap"
  | "volume24h"
  | "buyShare"
  | "liquidity"
  | "age"
  | "holders";

export interface ListColumnSort {
  readonly key: ListSortKey;
  readonly dir: "desc" | "asc";
}

export const LIST_SORT_LABELS: Readonly<Record<ListSortKey, string>> = {
  score: "Score",
  price: "Price",
  change24h: "24h%",
  marketCap: "Market cap",
  volume24h: "Volume 24h",
  buyShare: "Buy Flow",
  liquidity: "Liquidity",
  age: "Age",
  holders: "Holders",
};

const METRIC: Readonly<Record<ListSortKey, (t: EnrichedToken) => number | null>> = {
  score: (t) => scoreEnrichedToken(t)?.score ?? null,
  price: (t) => t.priceUsd,
  change24h: (t) => t.change24hPct,
  marketCap: (t) => t.marketCapUsd,
  volume24h: (t) => t.volume24hUsd,
  buyShare: (t) => t.buySharePct,
  liquidity: (t) => t.liquidityUsd,
  age: (t) => tokenAgeHours(t),
  holders: (t) => t.holders,
};

/** Cycles a table column sort: desc -> asc -> cleared. */
export function nextListSort(cur: ListColumnSort | null, key: ListSortKey): ListColumnSort | null {
  if (cur === null || cur.key !== key) return { key, dir: "desc" };
  return cur.dir === "desc" ? { key, dir: "asc" } : null;
}

/** Sorts tokens by a numeric list column, always keeping missing (null) figures last. */
export function sortTokensByColumn(
  tokens: readonly EnrichedToken[],
  sort: ListColumnSort,
): EnrichedToken[] {
  const read = METRIC[sort.key];
  return [...tokens].sort((a, b) => {
    if (sort.key === "price" && a.priceUsd === null && b.priceUsd === null) {
      const cmp = compareLaunchpadPrices(a, b, sort.dir);
      if (cmp !== null) return cmp;
    }
    const av = read(a);
    const bv = read(b);
    if (av === null && bv === null) return a.symbol.localeCompare(b.symbol);
    if (av === null) return 1;
    if (bv === null) return -1;
    const diff = sort.dir === "asc" ? av - bv : bv - av;
    return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol);
  });
}
