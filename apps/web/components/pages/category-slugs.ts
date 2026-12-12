/**
 * Category page definitions, token filtering, bundle selection, and sorting for /category/[slug].
 * Supports live feeds (`trending`, `hot`, `gainers`) and all eight reviewed token categories from
 * `TOKEN_CATEGORIES`, plus backward-compatible plural/alias slugs.
 */

import {
  biggestMovers,
  type EnrichedToken,
  TOKEN_CATEGORIES,
  type TokenCategory,
} from "../../lib/market/catalog";

export type CategorySlug =
  | "trending"
  | "hot"
  | "gainers"
  | "token"
  | "stablecoin"
  | "wrapped"
  | "lst"
  | "meme"
  | "stock"
  | "fund"
  | "commodity";

export type CategorySortKey = "marketCap" | "volume" | "change24h" | "price" | "name";

export interface CategoryPageDef {
  readonly slug: CategorySlug;
  readonly label: string;
  readonly about: string;
  readonly kind: "feed" | "category";
  readonly categoryId?: TokenCategory;
  readonly defaultSort: CategorySortKey;
}

export const MAG7_SYMBOLS: readonly string[] = [
  "AAPLx",
  "MSFTx",
  "GOOGLx",
  "AMZNx",
  "NVDAx",
  "METAx",
  "TSLAx",
];

const FEED_PAGES: readonly CategoryPageDef[] = [
  {
    slug: "trending",
    label: "Trending",
    about: "Reviewed Solana tokens ranked by 24-hour spot trading volume.",
    kind: "feed",
    defaultSort: "volume",
  },
  {
    slug: "hot",
    label: "Hot",
    about: "Non-stable Solana tokens showing the largest 24-hour price moves.",
    kind: "feed",
    defaultSort: "change24h",
  },
  {
    slug: "gainers",
    label: "Top Gainers",
    about: "Non-stable Solana tokens ranked by largest 24-hour price gains.",
    kind: "feed",
    defaultSort: "change24h",
  },
];

const MARKET_CATEGORY_PAGES: readonly CategoryPageDef[] = TOKEN_CATEGORIES.map((meta) => ({
  slug: meta.slug as CategorySlug,
  label: meta.label,
  about: meta.about,
  kind: "category",
  categoryId: meta.id,
  defaultSort: "marketCap",
}));

export const CATEGORY_PAGES: readonly CategoryPageDef[] = [...FEED_PAGES, ...MARKET_CATEGORY_PAGES];

const SLUG_BY_KEY: Readonly<Record<string, CategorySlug>> = {
  trending: "trending",
  hot: "hot",
  gainers: "gainers",
  "top-gainers": "gainers",
  token: "token",
  tokens: "token",
  stablecoin: "stablecoin",
  stablecoins: "stablecoin",
  stables: "stablecoin",
  wrapped: "wrapped",
  lst: "lst",
  lsts: "lst",
  "liquid-staking": "lst",
  meme: "meme",
  memes: "meme",
  stock: "stock",
  stocks: "stock",
  fund: "fund",
  funds: "fund",
  commodity: "commodity",
  commodities: "commodity",
};

/** Resolves a canonical slug or legacy alias to its category definition, or null if unknown. */
export function resolveCategorySlug(raw: string): CategoryPageDef | null {
  const canonical = SLUG_BY_KEY[raw.toLowerCase()];
  if (canonical === undefined) return null;
  return CATEGORY_PAGES.find((page) => page.slug === canonical) ?? null;
}

export function categoryHref(slug: CategorySlug): string {
  return `/category/${encodeURIComponent(slug)}`;
}

/** Selects the reviewed tokens belonging to a category or feed. */
export function filterCategoryTokens(
  def: CategoryPageDef,
  all: readonly EnrichedToken[],
): EnrichedToken[] {
  if (def.kind === "category" && def.categoryId !== undefined) {
    return all.filter((token) => token.category === def.categoryId);
  }
  if (def.slug === "hot") {
    const { up, down } = biggestMovers(all);
    const movers = [...up, ...down];
    if (movers.length > 0) {
      return movers.sort((a, b) =>
        compareDescNullable(
          a.change24hPct === null ? null : Math.abs(a.change24hPct),
          b.change24hPct === null ? null : Math.abs(b.change24hPct),
        ),
      );
    }
    return all.filter((token) => token.category !== "stable");
  }
  if (def.slug === "gainers") {
    const nonStable = all.filter((token) => token.category !== "stable");
    const gainers = nonStable.filter(
      (token) => token.change24hPct !== null && token.change24hPct > 0,
    );
    if (gainers.length > 0) {
      return gainers.sort(
        (a, b) =>
          compareDescNullable(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
      );
    }
    return nonStable;
  }
  return [...all];
}

function compareDescNullable(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** Sorts category tokens by the selected metric, placing missing values last. */
export function sortCategoryTokens(
  tokens: readonly EnrichedToken[],
  sortBy: CategorySortKey,
): EnrichedToken[] {
  const copy = [...tokens];
  copy.sort((a, b) => {
    switch (sortBy) {
      case "marketCap":
        return (
          compareDescNullable(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol)
        );
      case "volume":
        return (
          compareDescNullable(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol)
        );
      case "change24h":
        return (
          compareDescNullable(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol)
        );
      case "price":
        return compareDescNullable(a.priceUsd, b.priceUsd) || a.symbol.localeCompare(b.symbol);
      default:
        return a.name.localeCompare(b.name);
    }
  });
  return copy;
}

/** Picks up to 5 largest non-USDC tokens in a category for its equal-weight basket (empty if < 2). */
export function pickCategoryBundle(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const eligible = tokens.filter((t) => t.symbol.toUpperCase() !== "USDC");
  if (eligible.length < 2) return [];
  return sortCategoryTokens(eligible, "marketCap").slice(0, 5);
}

/** Picks the Magnificent 7 tokenized stocks in canonical order (empty if fewer than 2 exist). */
export function pickMag7Bundle(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const byUpper = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
  const picked = MAG7_SYMBOLS.map((sym) => byUpper.get(sym.toUpperCase())).filter(
    (t): t is EnrichedToken => t !== undefined,
  );
  return picked.length >= 2 ? picked : [];
}
