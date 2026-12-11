/**
 * Category page definitions, token filtering, and sorting for /category/[slug].
 * Supports both live feeds (`trending`, `hot`) and reviewed token categories
 * (`tokens`, `stables`, `memes`, `lsts`). Unknown slugs resolve to null (-> notFound()).
 */

import {
  biggestMovers,
  type EnrichedToken,
  TOKEN_CATEGORIES,
  type TokenCategory,
} from "../../lib/market/catalog";

export type CategorySlug = "trending" | "hot" | "tokens" | "stables" | "memes" | "lsts";

export type CategorySortKey = "marketCap" | "volume" | "change24h" | "price" | "name";

export interface CategoryPageDef {
  readonly slug: CategorySlug;
  readonly label: string;
  readonly about: string;
  readonly kind: "feed" | "category";
  readonly categoryId?: TokenCategory;
  readonly defaultSort: CategorySortKey;
}

const catMeta = (id: TokenCategory) => TOKEN_CATEGORIES.find((c) => c.id === id);

export const CATEGORY_PAGES: readonly CategoryPageDef[] = [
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
    slug: "tokens",
    label: catMeta("token")?.label ?? "Tokens",
    about: catMeta("token")?.about ?? "Core Solana ecosystem, DeFi, and infrastructure tokens.",
    kind: "category",
    categoryId: "token",
    defaultSort: "marketCap",
  },
  {
    slug: "stables",
    label: catMeta("stable")?.label ?? "Stablecoins",
    about: catMeta("stable")?.about ?? "Dollar-pegged tokens used for settlement and quoting.",
    kind: "category",
    categoryId: "stable",
    defaultSort: "marketCap",
  },
  {
    slug: "memes",
    label: catMeta("meme")?.label ?? "Memes",
    about: catMeta("meme")?.about ?? "Community-driven tokens with high spot turnover.",
    kind: "category",
    categoryId: "meme",
    defaultSort: "marketCap",
  },
  {
    slug: "lsts",
    label: catMeta("lst")?.label ?? "Liquid Staking",
    about: catMeta("lst")?.about ?? "Liquid staked SOL tokens accruing staking yield.",
    kind: "category",
    categoryId: "lst",
    defaultSort: "marketCap",
  },
];

const SLUG_BY_KEY: Readonly<Record<string, CategorySlug>> = {
  trending: "trending",
  hot: "hot",
  tokens: "tokens",
  stables: "stables",
  stablecoins: "stables",
  memes: "memes",
  lsts: "lsts",
  "liquid-staking": "lsts",
};

/** Resolves a route slug to its category definition, or null for unknown slugs. */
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
