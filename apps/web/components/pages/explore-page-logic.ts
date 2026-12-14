/**
 * Pure feed-tab filtering, category filtering, sorting, and URL sync helpers for `/explore`.
 */
import { type EnrichedToken, TOKEN_CATEGORIES, type TokenCategory } from "../../lib/market/catalog";
import type { ExploreSort } from "../home/MarketTools";

export type ExploreFeedTab = "all" | "trending" | "hot" | "gainers" | "losers" | "new";
export type ExploreCategoryFilter = "all" | TokenCategory;
export type ExploreWorkspaceTab = "tokens" | "pools" | "universe" | "log";

export function parseExploreWorkspace(raw: string | null | undefined): ExploreWorkspaceTab {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "pools") return "pools";
  if (v === "universe") return "universe";
  if (v === "log") return "log";
  return "tokens";
}

export const EXPLORE_WORKSPACE_HINTS: Readonly<Record<ExploreWorkspaceTab, string>> = {
  tokens: "Reviewed Solana catalog · live prices & buy flow",
  pools: "CoinGecko Onchain Megafilter · scored DEX pools",
  universe: "200+ Solana ecosystem tokens · perp leverage",
  log: "Session screening verdicts & risk audit log",
};

export const EXPLORE_WORKSPACE_TITLES: Readonly<Record<ExploreWorkspaceTab, string>> = {
  tokens: "Explore tokens",
  pools: "Explore DEX Pools",
  universe: "Explore All 200+ Solana Tokens",
  log: "Explore Decision Log",
};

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

  return [...base].sort(
    (a, b) => desc(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol),
  );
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
  return [...tokens].sort(
    (a, b) => desc(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol),
  );
}

/** Parses `/explore?tab=...&cat=...&verified=1` into validated feed, category, and verified state. */
export function parseExploreUrl(search: string): {
  readonly feed: ExploreFeedTab;
  readonly category: ExploreCategoryFilter;
  readonly verifiedOnly: boolean;
} {
  const qs = new URLSearchParams(search);
  const rawTab = (qs.get("tab") ?? "").toLowerCase();
  const rawCat = (qs.get("cat") ?? "").toLowerCase();
  const rawVerified = (qs.get("verified") ?? "").toLowerCase();
  return {
    feed: FEED_SET.has(rawTab) ? (rawTab as ExploreFeedTab) : "all",
    category: CAT_SET.has(rawCat) ? (rawCat as ExploreCategoryFilter) : "all",
    verifiedOnly: rawVerified === "1" || rawVerified === "true",
  };
}

/** Builds clean shareable `/explore?...` URL omitting default values. */
export function buildExploreUrl(
  feed: ExploreFeedTab,
  category: ExploreCategoryFilter,
  verifiedOnly = false,
  workspace: ExploreWorkspaceTab = "tokens",
): string {
  const qs = new URLSearchParams();
  if (workspace !== "tokens") qs.set("view", workspace);
  if (workspace === "tokens") {
    if (feed !== "all") qs.set("tab", feed);
    if (category !== "all") qs.set("cat", category);
    if (verifiedOnly) qs.set("verified", "1");
  }
  const q = qs.toString();
  return q.length > 0 ? `/explore?${q}` : "/explore";
}
