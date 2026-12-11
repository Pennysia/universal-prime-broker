import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { tokenCategory } from "../../lib/market/catalog";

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
  { href: "/new-tokens", label: "New", badges: [] },
] as const;

export const TYPE_TABS = [
  { href: "/category/tokens", label: "Tokens" },
  { href: "/category/stablecoins", label: "Stablecoins" },
  { href: "/category/memes", label: "Memes" },
  { href: "/category/lsts", label: "LSTs" },
] as const;

const CATEGORY_HREF: Readonly<Record<string, string>> = {
  token: "/category/tokens",
  stable: "/category/stablecoins",
  meme: "/category/memes",
  lst: "/category/lsts",
};

/** Maps a route pathname to the active Discover or Type tab href, or null if none. */
export function resolveCategoryTabHref(path: string | null): string | null {
  if (path === null || path === "/") return "/";
  if (path === "/category/trending" || path === "/category/hot") return "/category/trending";
  if (path === "/new-tokens" || path.startsWith("/new-tokens/")) return "/new-tokens";
  if (path === "/category/stables" || path === "/category/stablecoins") {
    return "/category/stablecoins";
  }
  if (path === "/category/liquid-staking" || path === "/category/lsts") return "/category/lsts";
  if (path === "/category/tokens" || path === "/category/memes") return path;
  const tok = /^\/t\/([^/]+)/.exec(path);
  if (!tok?.[1]) return null;
  try {
    const key = decodeURIComponent(tok[1]);
    const token = TOKEN_BY_KEY.get(key) ?? TOKEN_BY_KEY.get(key.toLowerCase());
    return token === undefined ? null : (CATEGORY_HREF[tokenCategory(token.symbol)] ?? null);
  } catch {
    return null;
  }
}
