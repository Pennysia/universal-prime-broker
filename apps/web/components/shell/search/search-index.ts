import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import {
  PROVIDER_PROFILES,
  type ProviderProfile,
  providerPath,
  tokenPath,
} from "../../../lib/providers/catalog";
import { QUICK_ROUTES, type QuickRouteEntry, SEARCH_CATEGORIES } from "./search-catalog";

export type TokenTier = "reviewed" | "ecosystem";

export interface SearchableToken {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd?: number | null;
  readonly change24hPct?: number | null;
  readonly tier?: TokenTier;
  readonly hasPerp?: boolean;
  readonly perpVenues?: readonly string[];
  readonly maxPerpLeverage?: number | null;
}

export type SearchItemKind = "wallet" | "token" | "pool" | "category" | "provider" | "route";

export interface SearchPoolMeta {
  readonly poolAddress: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly reserveUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly baseTokenMint: string;
}

export interface SearchResultItem {
  readonly id: string;
  readonly kind: SearchItemKind;
  readonly label: string;
  readonly sublabel: string;
  readonly href: string;
  readonly badge: string;
  readonly score: number;
  readonly token?: SearchableToken;
  readonly pool?: SearchPoolMeta;
  readonly provider?: ProviderProfile;
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface SearchCatalogResult {
  readonly query: string;
  readonly isEmptyQuery: boolean;
  readonly walletAction: SearchResultItem | null;
  readonly mintAction: SearchResultItem | null;
  readonly tokens: readonly SearchResultItem[];
  readonly categories: readonly SearchResultItem[];
  readonly providers: readonly SearchResultItem[];
  readonly routes: readonly SearchResultItem[];
  readonly items: readonly SearchResultItem[];
}

function scoreToken(token: SearchableToken, q: string): number {
  const sym = token.symbol.toLowerCase();
  const name = token.name.toLowerCase();
  const mint = token.mint.toLowerCase();
  if (sym === q) return 1000;
  if (mint === q) return 950;
  if (sym.startsWith(q)) return 850 - sym.length;
  if (mint.startsWith(q) && q.length >= 3) return 760;
  if (name.startsWith(q)) return 700 - name.length;
  if (sym.includes(q)) return 600 - sym.indexOf(q);
  if (name.includes(q)) return 500 - name.indexOf(q);
  if (q.length >= 4 && mint.includes(q)) return 400;
  return 0;
}

function scoreText(
  q: string,
  primary: string,
  secondary: string,
  keywords: readonly string[] = [],
  path = "",
): number {
  const p = primary.toLowerCase();
  const s = secondary.toLowerCase();
  const pth = path.toLowerCase();
  if (p === q || pth === q || pth === `/${q}`) return 800;
  if (p.startsWith(q)) return 650;
  if (pth.includes(q)) return 560;
  if (p.includes(q)) return 520;
  if (keywords.some((kw) => kw.toLowerCase() === q)) return 480;
  if (keywords.some((kw) => kw.toLowerCase().startsWith(q))) return 420;
  if (s.includes(q)) return 320;
  return 0;
}

function rankTop<T>(
  list: readonly T[],
  scoreOf: (entry: T) => number,
  tieOf: (entry: T) => string,
  limit: number,
  build: (entry: T, score: number) => SearchResultItem,
): SearchResultItem[] {
  return list
    .map((entry) => ({ entry, score: scoreOf(entry) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || tieOf(a.entry).localeCompare(tieOf(b.entry)))
    .slice(0, limit)
    .map((row) => build(row.entry, row.score));
}

const toTokenItem = (token: SearchableToken, score: number): SearchResultItem => ({
  id: `token-${token.mint}`,
  kind: "token",
  label: token.name,
  sublabel: token.symbol,
  href:
    token.tier === "ecosystem" ? `/t/${encodeURIComponent(token.mint)}` : tokenPath(token.symbol),
  badge: token.tier === "ecosystem" ? "Ecosystem" : "Reviewed",
  score,
  token,
});

const toRouteItem = (route: QuickRouteEntry, score: number): SearchResultItem => ({
  id: `route-${route.href}`,
  kind: "route",
  label: route.label,
  sublabel: route.description,
  href: route.href,
  badge: route.href,
  score,
});

/**
 * Pure ranked search across reviewed Solana tokens (symbol, name, mint prefix), categories,
 * liquidity providers, and quick storefront routes. Empty queries return instant suggestions.
 */
export function searchCatalog(
  query: string,
  tokens: readonly SearchableToken[] = REVIEWED_TOKENS,
  providers: readonly ProviderProfile[] = PROVIDER_PROFILES,
): SearchCatalogResult {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();

  if (q === "") {
    const suggestedTokens = tokens.slice(0, 6).map((token, idx) => toTokenItem(token, 100 - idx));
    const suggestedRoutes = QUICK_ROUTES.slice(0, 4).map((route, idx) =>
      toRouteItem(route, 50 - idx),
    );
    return {
      query: trimmed,
      isEmptyQuery: true,
      walletAction: null,
      mintAction: null,
      tokens: suggestedTokens,
      categories: [],
      providers: [],
      routes: suggestedRoutes,
      items: [...suggestedTokens, ...suggestedRoutes],
    };
  }

  const isUnknownAddress =
    SOLANA_ADDRESS.test(trimmed) && !tokens.some((token) => token.mint === trimmed);

  const walletAction: SearchResultItem | null = isUnknownAddress
    ? {
        id: `wallet-${trimmed}`,
        kind: "wallet",
        label: "Audit wallet in Fill Report",
        sublabel: `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`,
        href: `/report?wallet=${encodeURIComponent(trimmed)}`,
        badge: "Audit",
        score: 1200,
      }
    : null;

  const mintAction: SearchResultItem | null = isUnknownAddress
    ? {
        id: `mint-${trimmed}`,
        kind: "token",
        label: `Open token ${trimmed.slice(0, 4)}…${trimmed.slice(-4)} →`,
        sublabel: trimmed,
        href: `/t/${encodeURIComponent(trimmed)}`,
        badge: "Mint",
        score: 1150,
      }
    : null;

  const matchedTokens = rankTop(
    tokens,
    (t) => scoreToken(t, q),
    (t) => `${t.tier === "ecosystem" ? "1" : "0"}-${t.symbol}`,
    8,
    toTokenItem,
  );

  const matchedCategories = rankTop(
    SEARCH_CATEGORIES,
    (c) => scoreText(q, c.label, c.about, c.keywords, c.slug),
    (c) => c.label,
    4,
    (c, score) => ({
      id: `category-${c.slug}`,
      kind: "category",
      label: c.label,
      sublabel: c.about,
      href: c.href,
      badge: "Category",
      score,
    }),
  );

  const matchedProviders = rankTop(
    providers,
    (p) => scoreText(q, p.name, p.kindLabel, [p.id, p.category, p.summary], p.id),
    (p) => p.name,
    4,
    (p, score) => ({
      id: `provider-${p.id}`,
      kind: "provider",
      label: p.name,
      sublabel: p.kindLabel,
      href: providerPath(p.id),
      badge: "Provider",
      score,
      provider: p,
    }),
  );

  const matchedRoutes = rankTop(
    QUICK_ROUTES,
    (r) => scoreText(q, r.label, r.description, r.keywords, r.href),
    (r) => r.label,
    4,
    toRouteItem,
  );

  return {
    query: trimmed,
    isEmptyQuery: false,
    walletAction,
    mintAction,
    tokens: matchedTokens,
    categories: matchedCategories,
    providers: matchedProviders,
    routes: matchedRoutes,
    items: [
      ...(walletAction ? [walletAction] : []),
      ...(mintAction ? [mintAction] : []),
      ...matchedTokens,
      ...matchedCategories,
      ...matchedProviders,
      ...matchedRoutes,
    ],
  };
}
