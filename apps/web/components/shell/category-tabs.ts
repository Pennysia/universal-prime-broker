import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { TOKEN_CATEGORIES, type TokenCategory, tokenCategory } from "../../lib/market/catalog";

/** Up to 7 bookmarked tokens plus Add (<= 7 saved) or More (8+ saved). */
export const WATCHLIST_SLOTS = 8;
export const ADD_TO_WATCHLIST_HREF = "/#explore";
export const FULL_WATCHLIST_HREF = "/portfolio?tab=watchlist";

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
    shown: overflow ? saved.slice(0, WATCHLIST_SLOTS - 1) : saved,
  };
}

/** Translates vertical wheel events into horizontal scroll on overflowed tab strips. */
export function handleRowWheel(el: HTMLDivElement, event: WheelEvent): void {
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
export function stepRowScroll(el: HTMLDivElement | null, dir: -1 | 1): void {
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

const pickBadges = (symbols: readonly string[]) =>
  symbols.flatMap((s) => {
    const t = TOKEN_BY_KEY.get(s.toLowerCase());
    return t === undefined ? [] : [t];
  });

export const MARKETS_TAB_EVENT = "upb:markets-tab";

export const PRIMARY_TABS = [
  { href: "/", label: "Home" },
  { href: "/markets", label: "Market" },
  { href: "/markets?tab=news", label: "News" },
] as const;

export const DISCOVER_TABS = [
  { href: "/category/trending", label: "Trending", badges: pickBadges(["SOL", "USDC", "JUP"]) },
  { href: "/category/hot", label: "Hot", badges: pickBadges(["BONK", "WIF", "PYTH"]) },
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

function isNewsTab(search: string, hash: string): boolean {
  if (hash.toLowerCase() === "#news") return true;
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).get("tab")?.toLowerCase() === "news";
}

/** Maps a route pathname (canonical, legacy alias, `/markets`, or `/t/[symbol]`) to the active tab href. */
export function resolveCategoryTabHref(path: string | null, search = "", hash = ""): string | null {
  if (path === null || path === "/") return "/";
  if (path === "/markets" || path.startsWith("/markets/")) {
    return isNewsTab(search, hash) ? "/markets?tab=news" : "/markets";
  }
  if (path === "/category/trending") return "/category/trending";
  if (path === "/category/hot") return "/category/hot";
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
