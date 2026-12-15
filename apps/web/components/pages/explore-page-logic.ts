/**
 * Pure feed-tab filtering, category filtering, sorting, and URL sync helpers for `/explore`.
 */
import { SOL_MINT } from "@upb/core/fees";
import { type EnrichedToken, TOKEN_CATEGORIES, type TokenCategory } from "../../lib/market/catalog";
import type { ExploreSort } from "../home/MarketTools";

export type ExploreSectionTab =
  | "tokens"
  | "rankings"
  | "bundles"
  | "markets"
  | "providers"
  | "transactions";
export type ExploreFeedTab = "all" | "trending" | "hot" | "gainers" | "losers" | "new";
export type ExploreCategoryFilter = "all" | TokenCategory;

export const EXPLORE_SECTION_TABS: readonly {
  readonly id: ExploreSectionTab;
  readonly label: string;
}[] = [
  { id: "tokens", label: "Explore tokens" },
  { id: "rankings", label: "Rankings" },
  { id: "bundles", label: "Bundles" },
  { id: "markets", label: "Market Data" },
  { id: "providers", label: "Providers" },
  { id: "transactions", label: "Transactions" },
];

export const EXPLORE_FEED_TABS: readonly {
  readonly id: ExploreFeedTab;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "trending", label: "Trending" },
  { id: "hot", label: "Hot" },
  { id: "gainers", label: "Top Gainers" },
  { id: "losers", label: "Top Losers" },
  { id: "new", label: "Newly Listed" },
];

export const EXPLORE_CATEGORY_CHIPS: readonly {
  readonly id: ExploreCategoryFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All categories" },
  ...TOKEN_CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
];

const SECTION_SET: ReadonlySet<string> = new Set(EXPLORE_SECTION_TABS.map((t) => t.id));
const FEED_SET: ReadonlySet<string> = new Set(EXPLORE_FEED_TABS.map((t) => t.id));
const CAT_SET: ReadonlySet<string> = new Set(EXPLORE_CATEGORY_CHIPS.map((c) => c.id));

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

function compareByMcapSolFirst(a: EnrichedToken, b: EnrichedToken): number {
  if (a.mint === SOL_MINT && b.mint !== SOL_MINT) return -1;
  if (b.mint === SOL_MINT && a.mint !== SOL_MINT) return 1;
  return desc(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol);
}

/** Default sort key corresponding to each main feed tab. */
export function defaultSortForFeed(feed: ExploreFeedTab): ExploreSort {
  if (feed === "trending") return "volume";
  if (feed === "gainers") return "gainers";
  if (feed === "losers") return "losers";
  return "mcap";
}

/** Filters and orders tokens by main feed tab, category, search query, verified flag, and optional sort override. */
export function filterAndOrderExploreTokens(
  tokens: readonly EnrichedToken[],
  opts: {
    readonly feed: ExploreFeedTab;
    readonly category: ExploreCategoryFilter;
    readonly query: string;
    readonly sortOverride: ExploreSort | null;
    readonly verifiedOnly?: boolean;
  },
): EnrichedToken[] {
  const q = opts.query.trim().toLowerCase();
  const base = tokens.filter((t) => {
    if (opts.verifiedOnly === true && t.verified === false) return false;
    if (opts.category !== "all" && t.category !== opts.category) return false;
    if (q === "") return true;
    return (
      t.symbol.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q) ||
      t.mint.toLowerCase().includes(q)
    );
  });

  if (opts.sortOverride !== null) {
    return sortByExplicit(base, opts.sortOverride);
  }

  if (opts.feed === "trending") {
    return [...base].sort(
      (a, b) => desc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol),
    );
  }

  if (opts.feed === "hot") {
    const nonStable = base.filter((t) => t.category !== "stable" && t.change24hPct !== null);
    const pool = nonStable.length > 0 ? nonStable : base;
    return [...pool].sort((a, b) => {
      const av = a.change24hPct === null ? null : Math.abs(a.change24hPct);
      const bv = b.change24hPct === null ? null : Math.abs(b.change24hPct);
      return desc(av, bv) || a.symbol.localeCompare(b.symbol);
    });
  }

  if (opts.feed === "gainers") {
    const pos = base.filter(
      (t) => t.category !== "stable" && t.change24hPct !== null && t.change24hPct > 0,
    );
    const pool = pos.length > 0 ? pos : base;
    return [...pool].sort(
      (a, b) => desc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }

  if (opts.feed === "losers") {
    const neg = base.filter(
      (t) => t.category !== "stable" && t.change24hPct !== null && t.change24hPct < 0,
    );
    const pool = neg.length > 0 ? neg : base;
    return [...pool].sort(
      (a, b) => asc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }

  return [...base].sort(compareByMcapSolFirst);
}

function sortByExplicit(tokens: readonly EnrichedToken[], sort: ExploreSort): EnrichedToken[] {
  if (sort === "gainers") {
    return [...tokens].sort(
      (a, b) => desc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }
  if (sort === "losers") {
    return [...tokens].sort(
      (a, b) => asc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }
  if (sort === "name") return [...tokens].sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "volume") {
    return [...tokens].sort(
      (a, b) => desc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol),
    );
  }
  if (sort === "price") {
    return [...tokens].sort(
      (a, b) => desc(a.priceUsd, b.priceUsd) || a.symbol.localeCompare(b.symbol),
    );
  }
  return [...tokens].sort(compareByMcapSolFirst);
}

const CAT_ALIAS: Readonly<Record<string, ExploreCategoryFilter>> = {
  tokens: "token",
  stablecoin: "stable",
  stablecoins: "stable",
  stables: "stable",
  lsts: "lst",
  "liquid-staking": "lst",
  memes: "meme",
  stocks: "stock",
  funds: "fund",
  commodities: "commodity",
};

/** Parses `/explore?tab=...&cat=...&verified=1` into validated section, feed, category, and verified state. */
export function parseExploreUrl(
  search: string,
  hash = "",
): {
  readonly section: ExploreSectionTab;
  readonly feed: ExploreFeedTab;
  readonly category: ExploreCategoryFilter;
  readonly verifiedOnly: boolean;
} {
  const qs = new URLSearchParams(search);
  const rawTab = (qs.get("tab") ?? "").toLowerCase();
  const rawCat = (qs.get("cat") ?? qs.get("category") ?? "").toLowerCase();
  const normalizedCat = CAT_ALIAS[rawCat] ?? rawCat;
  const rawVerified = (qs.get("verified") ?? "").toLowerCase();
  const normalizedHash = hash.toLowerCase();
  const isRankingHash =
    normalizedHash === "#trending" ||
    normalizedHash === "#gainers" ||
    normalizedHash === "#losers" ||
    normalizedHash === "#new";
  const section: ExploreSectionTab = SECTION_SET.has(rawTab)
    ? (rawTab as ExploreSectionTab)
    : normalizedHash.startsWith("#bundle")
      ? "bundles"
      : isRankingHash
        ? "rankings"
        : "tokens";
  return {
    section,
    feed: FEED_SET.has(rawTab) ? (rawTab as ExploreFeedTab) : "all",
    category: CAT_SET.has(normalizedCat) ? (normalizedCat as ExploreCategoryFilter) : "all",
    verifiedOnly: rawVerified === "1" || rawVerified === "true",
  };
}

/** Builds clean shareable `/explore?...` URL omitting default values. */
export function buildExploreUrl(
  feed: ExploreFeedTab,
  category: ExploreCategoryFilter,
  verifiedOnly = false,
  section: ExploreSectionTab = "tokens",
): string {
  const qs = new URLSearchParams();
  if (section !== "tokens") {
    qs.set("tab", section);
    if ((section === "bundles" || section === "rankings") && category !== "all") {
      qs.set("cat", category);
    }
    const q = qs.toString();
    return q.length > 0 ? `/explore?${q}` : "/explore";
  }
  if (feed !== "all") qs.set("tab", feed);
  if (category !== "all") qs.set("cat", category);
  if (verifiedOnly) qs.set("verified", "1");
  const q = qs.toString();
  return q.length > 0 ? `/explore?${q}` : "/explore";
}
