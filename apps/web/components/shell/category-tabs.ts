import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { TOKEN_CATEGORIES, type TokenCategory, tokenCategory } from "../../lib/market/catalog";

/** Up to 7 bookmarked tokens plus Add (<= 7 saved) or More (8+ saved). */
export const WATCHLIST_SLOTS = 8;
export const ADD_TO_WATCHLIST_HREF = "/#explore";
export const FULL_WATCHLIST_HREF = "/portfolio?tab=watchlist";

export const TOKEN_BY_MINT = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.map((t) => [t.mint, t]),
);

const TOKEN_BY_KEY = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.flatMap((t) => [
    [t.mint, t],
    [t.symbol.toLowerCase(), t],
  ]),
);

const pickBadges = (symbols: readonly string[]) =>
  symbols.flatMap((s) => {
    const t = TOKEN_BY_KEY.get(s.toLowerCase());
    return t === undefined ? [] : [t];
  });

export const DISCOVER_TABS = [
  { href: "/", label: "Trending", badges: pickBadges(["SOL", "USDC", "JUP"]) },
  { href: "/category/trending", label: "Hot", badges: pickBadges(["BONK", "WIF", "PYTH"]) },
  { href: "/new-tokens", label: "New", badges: pickBadges(["PUMP", "ORE", "PENGU"]) },
] as const;

export const TYPE_TABS = TOKEN_CATEGORIES.map((category) => ({
  href: `/category/${category.slug}`,
  label: category.label,
}));

const CATEGORY_HREF: Readonly<Record<TokenCategory, string>> = {
  token: "/category/token",
  stable: "/category/stablecoin",
  wrapped: "/category/wrapped",
  lst: "/category/lst",
  meme: "/category/meme",
  stock: "/category/stock",
  fund: "/category/fund",
  commodity: "/category/commodity",
};

const SLUG_TO_HREF: Readonly<Record<string, string>> = {
  token: "/category/token",
  tokens: "/category/token",
  stablecoin: "/category/stablecoin",
  stablecoins: "/category/stablecoin",
  stables: "/category/stablecoin",
  wrapped: "/category/wrapped",
  lst: "/category/lst",
  lsts: "/category/lst",
  "liquid-staking": "/category/lst",
  meme: "/category/meme",
  memes: "/category/meme",
  stock: "/category/stock",
  stocks: "/category/stock",
  fund: "/category/fund",
  funds: "/category/fund",
  commodity: "/category/commodity",
  commodities: "/category/commodity",
};

/** Maps a route pathname (canonical, legacy alias, or `/t/[symbol]`) to the active tab href. */
export function resolveCategoryTabHref(path: string | null): string | null {
  if (path === null || path === "/") return "/";
  if (path === "/category/trending" || path === "/category/hot") return "/category/trending";
  if (path === "/new-tokens" || path.startsWith("/new-tokens/")) return "/new-tokens";
  const cat = /^\/category\/([^/]+)/.exec(path);
  if (cat?.[1]) return SLUG_TO_HREF[cat[1].toLowerCase()] ?? null;
  const tok = /^\/t\/([^/]+)/.exec(path);
  if (!tok?.[1]) return null;
  try {
    const key = decodeURIComponent(tok[1]);
    const token = TOKEN_BY_KEY.get(key) ?? TOKEN_BY_KEY.get(key.toLowerCase());
    return token === undefined ? null : CATEGORY_HREF[tokenCategory(token.symbol)];
  } catch {
    return null;
  }
}
