import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { TOKEN_CATEGORIES, type TokenCategory, tokenCategory } from "../../lib/market/catalog";

/** Up to 5 bookmarked tokens plus Add (< 5 saved) or More (5+ saved -> /bookmarks). */
export const WATCHLIST_SLOTS = 5;
export const ADD_TO_WATCHLIST_HREF = "/#explore";
export const FULL_WATCHLIST_HREF = "/bookmarks";

export const TOKEN_BY_MINT = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.map((t) => [t.mint, t]),
);

/** Resolves bookmarked mints into visible watchlist chips plus overflow state. */
export function resolveWatchlistChips(ids: ReadonlySet<string>) {
  const saved = Array.from(ids).flatMap((mint) => {
    const token = TOKEN_BY_MINT.get(mint);
    return token === undefined ? [] : [token];
  });
  const overflow = saved.length >= WATCHLIST_SLOTS;
  return {
    savedCount: saved.length,
    overflow,
    shown: saved.slice(0, WATCHLIST_SLOTS),
  };
}

/** Translates vertical wheel events into horizontal scroll on overflowed tab strips. */
export function handleRowWheel(el: HTMLElement, event: WheelEvent): void {
  if (event.defaultPrevented || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const max = el.scrollWidth - el.clientWidth;
  if (
    max <= 0 ||
    (event.deltaY < 0 && el.scrollLeft <= 0) ||
    (event.deltaY > 0 && el.scrollLeft >= max)
  ) {
    return;
  }
  event.preventDefault();
  el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + event.deltaY));
}

/** Scrolls a horizontal tab strip by 70% of its width, honoring reduced-motion preferences. */
export function stepRowScroll(el: HTMLElement | null, dir: -1 | 1): void {
  if (el === null) return;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  el.scrollBy({
    left: dir * Math.round(el.clientWidth * 0.7),
    behavior: calm ? "auto" : "smooth",
  });
}

const TOKEN_BY_KEY = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.flatMap((t) => [
    [t.mint, t],
    [t.symbol.toLowerCase(), t],
  ]),
);

export const PRIMARY_TABS = [
  { href: "/", label: "Home" },
  { href: "/explore?tab=markets", label: "Market" },
  { href: "/explore?tab=markets&section=news", label: "News" },
] as const;

export const DISCOVER_TABS = [
  { href: "/explore?tab=markets&section=pools", label: "DEX Pools" },
  { href: "/explore?tab=rankings#trending", label: "Trending" },
  { href: "/explore?tab=rankings#gainers", label: "Top Gainers" },
  { href: "/explore?tab=rankings#losers", label: "Top Losers" },
  { href: "/new-tokens", label: "Newly Listed" },
] as const;

export const TYPE_TABS = TOKEN_CATEGORIES.map((category) => ({
  href: `/explore?cat=${category.id}`,
  label: category.label,
}));

const CATEGORY_HREF: Readonly<Record<TokenCategory, string>> = {
  token: "/explore?cat=token",
  stable: "/explore?cat=stable",
  wrapped: "/explore?cat=wrapped",
  lst: "/explore?cat=lst",
  meme: "/explore?cat=meme",
  stock: "/explore?cat=stock",
  fund: "/explore?cat=fund",
  commodity: "/explore?cat=commodity",
};

const SLUG_TO_HREF: Readonly<Record<string, string>> = {
  token: "/explore?cat=token",
  tokens: "/explore?cat=token",
  stable: "/explore?cat=stable",
  stablecoin: "/explore?cat=stable",
  stablecoins: "/explore?cat=stable",
  stables: "/explore?cat=stable",
  wrapped: "/explore?cat=wrapped",
  lst: "/explore?cat=lst",
  lsts: "/explore?cat=lst",
  "liquid-staking": "/explore?cat=lst",
  meme: "/explore?cat=meme",
  memes: "/explore?cat=meme",
  stock: "/explore?cat=stock",
  stocks: "/explore?cat=stock",
  fund: "/explore?cat=fund",
  funds: "/explore?cat=fund",
  commodity: "/explore?cat=commodity",
  commodities: "/explore?cat=commodity",
};

/** Maps a route pathname (`/explore`, `/markets`, `/news`, or `/t/[symbol]`) to the active tab href. */
export function resolveCategoryTabHref(path: string | null): string | null {
  if (path === null || path === "/") return "/";
  if (path === "/explore" || path.startsWith("/explore/")) return "/explore";
  if (path === "/markets" || path.startsWith("/markets/")) return "/explore?tab=markets";
  if (path === "/screener" || path.startsWith("/screener/")) {
    return "/explore?tab=markets&section=pools";
  }
  if (path === "/news" || path.startsWith("/news/")) return "/explore?tab=markets&section=news";
  if (path === "/new-tokens" || path.startsWith("/new-tokens/")) return "/new-tokens";
  const cat = /^\/category\/([^/]+)/.exec(path);
  if (cat?.[1]) {
    const key = cat[1].toLowerCase();
    if (key === "trending" || key === "hot") return "/explore?tab=rankings#trending";
    if (key === "gainers" || key === "top-gainers") return "/explore?tab=rankings#gainers";
    return SLUG_TO_HREF[key] ?? null;
  }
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
