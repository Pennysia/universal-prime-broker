/**
 * Pure column-sorting helpers for the 12-column `TokenList` table, supporting both
 * reviewed numeric USD prices and bigint-exact launchpad decimal-string prices.
 */
import type { EnrichedToken } from "../../lib/market/catalog";
import { compareLaunchpadPrices } from "../pages/explore-launchpad";

export type ListSortKey =
  | "rank"
  | "price"
  | "change24h"
  | "marketCap"
  | "volume24h"
  | "openInterest"
  | "funding"
  | "buyShare"
  | "liquidity"
  | "holders";

export interface ListColumnSort {
  readonly key: ListSortKey;
  readonly dir: "desc" | "asc";
}

export const LIST_SORT_LABELS: Readonly<Record<ListSortKey, string>> = {
  rank: "Token",
  price: "Price",
  change24h: "24h%",
  marketCap: "M Cap",
  volume24h: "Vol.",
  openInterest: "OI",
  funding: "Funding",
  buyShare: "Buy Flow",
  liquidity: "Liquidity",
  holders: "Holders",
};

export const LIST_SORT_TITLES: Readonly<Partial<Record<ListSortKey, string>>> = {
  marketCap: "Market Cap",
  volume24h: "Volume 24h",
  openInterest: "Open Interest",
};

const METRIC: Readonly<Record<Exclude<ListSortKey, "rank">, (t: EnrichedToken) => number | null>> =
  {
    price: (t) => t.priceUsd,
    change24h: (t) => t.change24hPct,
    marketCap: (t) => t.marketCapUsd,
    volume24h: (t) => t.volume24hUsd,
    openInterest: (t) => t.perps?.totalOpenInterestUsd ?? null,
    funding: (t) => t.perps?.fundingRateHourlyBps ?? null,
    buyShare: (t) => t.buySharePct,
    liquidity: (t) => t.liquidityUsd,
    holders: (t) => t.holders,
  };

/** Cycles a table column sort: rank toggles 1->N / N->1; metrics cycle desc -> asc -> cleared. */
export function nextListSort(cur: ListColumnSort | null, key: ListSortKey): ListColumnSort | null {
  if (key === "rank") {
    if (cur === null) return { key: "rank", dir: "desc" };
    if (cur.key !== "rank") return { key: "rank", dir: "asc" };
    return cur.dir === "asc" ? { key: "rank", dir: "desc" } : { key: "rank", dir: "asc" };
  }
  if (cur === null || cur.key !== key) return { key, dir: "desc" };
  return cur.dir === "desc" ? { key, dir: "asc" } : null;
}

/** Sorts tokens by a numeric list column (or rank order), keeping missing (null) figures last. */
export function sortTokensByColumn(
  tokens: readonly EnrichedToken[],
  sort: ListColumnSort,
): EnrichedToken[] {
  if (sort.key === "rank") {
    return sort.dir === "desc" ? [...tokens].reverse() : [...tokens];
  }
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
