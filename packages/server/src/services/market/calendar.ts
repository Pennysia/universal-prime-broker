/**
 * CoinGecko-powered Market Calendar & per-token Chart Events loaders:
 * - `GET /api/v1/market/calendar`: CoinGecko `/coins/list/new` listings + `/news` catalysts.
 * - `GET /api/v1/tokens/:key/events`: per-token `/news?coin_id=<id>` + listing event.
 * Fails closed (`events: []`, `source: null`) when upstream fails; memory-only SWR <= 24 h.
 */
import type { NewCoinListing } from "@upb/coingecko/endpoints/calendar-feed";
import type { NewsArticle } from "@upb/coingecko/endpoints/intelligence-feed";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import { isAddress, type TokenInfo, mint as toMint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import type { UniverseLoader } from "./universe";

const CALENDAR_FRESH_MS = 2 * 60_000;
const CALENDAR_STALE_MS = 10 * 60_000;
const TOKEN_EVENTS_FRESH_MS = 3 * 60_000;
const TOKEN_EVENTS_STALE_MS = 15 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const MAJOR_NEWS_COINS = ["solana", "bitcoin", "ethereum", "jupiter-exchange-solana"] as const;

export type CalendarEventKind = "news" | "listing";
export interface CalendarTokenRef {
  readonly symbol: string;
  readonly name: string;
  readonly mint: string | null;
  readonly coingeckoId: string;
}
export interface MarketCalendarEvent {
  readonly id: string;
  readonly kind: CalendarEventKind;
  readonly title: string;
  readonly url: string | null;
  readonly sourceName: string | null;
  readonly author: string | null;
  readonly imageUrl: string | null;
  readonly timestamp: UnixMs;
  readonly dayKey: string;
  readonly solana: boolean;
  readonly tokens: readonly CalendarTokenRef[];
}
export interface MarketCalendarResponse {
  readonly events: readonly MarketCalendarEvent[];
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | null;
}
export interface TokenEventsResponse extends MarketCalendarResponse {
  readonly coingeckoId: string | null;
  readonly symbol: string | null;
}

export interface CalendarLoaderDeps {
  readonly coingecko: Partial<CoinGeckoExtras>;
  readonly universe?: UniverseLoader;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export interface CalendarLoader {
  loadMarket(): Promise<MarketCalendarResponse>;
  loadToken(key: string): Promise<TokenEventsResponse>;
}

const utcDayKey = (ts: UnixMs): string => new Date(ts).toISOString().slice(0, 10);

async function safe<T>(
  fn: (() => Promise<{ ok: true; value: T } | { ok: false }>) | undefined,
): Promise<T | null> {
  if (!fn) return null;
  try {
    const res = await fn();
    return res.ok ? res.value : null;
  } catch {
    return null;
  }
}

function resolveNewsTokens(
  relatedCoinIds: readonly string[],
  byCgId: ReadonlyMap<string, TokenInfo>,
  solByCgId: ReadonlyMap<string, string> | null,
): { readonly tokens: CalendarTokenRef[]; readonly solana: boolean } {
  const out: CalendarTokenRef[] = [];
  const seen = new Set<string>();
  let solana = false;
  for (const rawId of relatedCoinIds) {
    const id = rawId.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === "solana") solana = true;
    const rev = byCgId.get(id);
    if (rev !== undefined) {
      solana = true;
      out.push({ symbol: rev.symbol, name: rev.name, mint: rev.mint, coingeckoId: id });
      continue;
    }
    const solMint = solByCgId?.get(id) ?? null;
    if (solMint !== null) {
      solana = true;
      out.push({
        symbol: id.replace(/-/g, " ").slice(0, 12).toUpperCase(),
        name: id,
        mint: solMint,
        coingeckoId: id,
      });
    }
  }
  return { tokens: out, solana };
}

function articleToEvent(
  a: NewsArticle,
  byCgId: ReadonlyMap<string, TokenInfo>,
  solByCgId: ReadonlyMap<string, string> | null,
  fallbackId?: string,
): MarketCalendarEvent | null {
  if (a.postedAt === null) return null;
  const ids =
    fallbackId && !a.relatedCoinIds.includes(fallbackId)
      ? [fallbackId, ...a.relatedCoinIds]
      : a.relatedCoinIds;
  const { tokens, solana } = resolveNewsTokens(ids, byCgId, solByCgId);
  return {
    id: `news:${a.url}`,
    kind: "news",
    title: a.title,
    url: a.url,
    sourceName: a.sourceName,
    author: a.author,
    imageUrl: a.imageUrl,
    timestamp: a.postedAt,
    dayKey: utcDayKey(a.postedAt),
    solana,
    tokens,
  };
}

function listingToEvent(
  item: NewCoinListing,
  byCgId: ReadonlyMap<string, TokenInfo>,
  solByCgId: ReadonlyMap<string, string> | null,
): MarketCalendarEvent {
  const rev = byCgId.get(item.id);
  const mint = rev?.mint ?? solByCgId?.get(item.id) ?? null;
  const symbol = rev?.symbol ?? item.symbol;
  return {
    id: `listing:${item.id}`,
    kind: "listing",
    title: `${item.name} (${symbol}) listed on CoinGecko`,
    url: `https://www.coingecko.com/en/coins/${encodeURIComponent(item.id)}`,
    sourceName: "CoinGecko Listings",
    author: null,
    imageUrl: null,
    timestamp: item.activatedAt,
    dayKey: utcDayKey(item.activatedAt),
    solana: mint !== null,
    tokens: [{ symbol, name: item.name, mint, coingeckoId: item.id }],
  };
}

function appendUniqueNews(
  out: MarketCalendarEvent[],
  seen: Set<string>,
  list: readonly NewsArticle[] | null | undefined,
  byCgId: ReadonlyMap<string, TokenInfo>,
  solByCgId: ReadonlyMap<string, string> | null,
  fallbackId?: string,
): void {
  for (const a of list ?? []) {
    if (seen.has(a.url)) continue;
    const ev = articleToEvent(a, byCgId, solByCgId, fallbackId);
    if (ev !== null) {
      seen.add(a.url);
      out.push(ev);
    }
  }
}

export function createCalendarLoader(deps: CalendarLoaderDeps): CalendarLoader {
  const catalog = deps.tokens ?? REVIEWED_TOKENS;
  const byCgId = new Map<string, TokenInfo>();
  const byMint = new Map<string, TokenInfo>();
  const bySymbol = new Map<string, TokenInfo>();
  for (const t of catalog) {
    if (t.coingeckoId !== null) byCgId.set(t.coingeckoId.toLowerCase(), t);
    byMint.set(t.mint, t);
    bySymbol.set(t.symbol.toLowerCase(), t);
  }
  const marketSwr = deps.cache.create<MarketCalendarResponse>("market.calendar", {
    freshMs: CALENDAR_FRESH_MS,
    staleMs: CALENDAR_STALE_MS,
    maxEntries: 2,
  });
  const tokenSwr = deps.cache.create<TokenEventsResponse>("market.token-events", {
    freshMs: TOKEN_EVENTS_FRESH_MS,
    staleMs: TOKEN_EVENTS_STALE_MS,
    maxEntries: 64,
  });

  const run = <T>(
    fn: ((p: "interactive") => Promise<{ ok: true; value: T } | { ok: false }>) | undefined,
  ) => safe(fn ? () => fn("interactive") : undefined);

  async function buildMarket(): Promise<MarketCalendarResponse> {
    const cg = deps.coingecko;
    const cn = cg.coinNews;
    const [broadNews, newCoins, platforms, ...coinBatches] = await Promise.all([
      run(cg.marketNewsFeed ?? cg.news),
      run(cg.newCoinsList),
      run(cg.solanaPlatformIndex),
      ...MAJOR_NEWS_COINS.map((id) => safe(cn ? () => cn(id, "interactive") : undefined)),
    ]);
    const solByCgId = platforms?.byCoinId ?? null;
    const events: MarketCalendarEvent[] = [];
    const seen = new Set<string>();
    appendUniqueNews(events, seen, broadNews, byCgId, solByCgId);
    for (let i = 0; i < coinBatches.length; i += 1) {
      appendUniqueNews(events, seen, coinBatches[i], byCgId, solByCgId, MAJOR_NEWS_COINS[i]);
    }
    for (const item of newCoins ?? []) events.push(listingToEvent(item, byCgId, solByCgId));
    events.sort((a, b) => b.timestamp - a.timestamp);
    return { events, observedAt: deps.clock.now(), source: events.length > 0 ? "coingecko" : null };
  }

  async function resolveCoinTarget(
    rawKey: string,
  ): Promise<{ readonly coingeckoId: string; readonly symbol: string | null } | null> {
    const trimmed = rawKey.trim();
    const rev = byMint.get(trimmed) ?? bySymbol.get(trimmed.toLowerCase());
    if (rev?.coingeckoId) return { coingeckoId: rev.coingeckoId, symbol: rev.symbol };
    if (isAddress(trimmed)) {
      const platforms = await run(deps.coingecko.solanaPlatformIndex);
      const fromPlat = platforms?.byMint.get(toMint(trimmed)) ?? null;
      if (fromPlat !== null) {
        return { coingeckoId: fromPlat.id, symbol: rev?.symbol ?? fromPlat.symbol };
      }
    }
    if (deps.universe !== undefined) {
      const uni = await deps.universe.load({ limit: 300 }).catch(() => null);
      const hit = uni?.tokens.find(
        (t) => t.mint === trimmed || t.symbol.toLowerCase() === trimmed.toLowerCase(),
      );
      if (hit?.coingeckoId) return { coingeckoId: hit.coingeckoId, symbol: hit.symbol };
    }
    const lower = trimmed.toLowerCase();
    return COIN_ID_RE.test(lower) ? { coingeckoId: lower, symbol: rev?.symbol ?? null } : null;
  }

  async function buildToken(rawKey: string): Promise<TokenEventsResponse> {
    const target = await resolveCoinTarget(rawKey);
    if (target === null) {
      return {
        coingeckoId: null,
        symbol: null,
        events: [],
        observedAt: deps.clock.now(),
        source: null,
      };
    }
    const cn = deps.coingecko.coinNews;
    const [articles, newCoins, platforms] = await Promise.all([
      safe(cn ? () => cn(target.coingeckoId, "interactive") : undefined),
      run(deps.coingecko.newCoinsList),
      run(deps.coingecko.solanaPlatformIndex),
    ]);
    const solByCgId = platforms?.byCoinId ?? null;
    const events: MarketCalendarEvent[] = [];
    appendUniqueNews(events, new Set(), articles, byCgId, solByCgId, target.coingeckoId);
    const listing = newCoins?.find((c) => c.id === target.coingeckoId) ?? null;
    if (listing !== null) events.push(listingToEvent(listing, byCgId, solByCgId));
    events.sort((a, b) => b.timestamp - a.timestamp);
    return {
      coingeckoId: target.coingeckoId,
      symbol: target.symbol,
      events,
      observedAt: deps.clock.now(),
      source: articles !== null || listing !== null ? "coingecko" : null,
    };
  }

  return {
    async loadMarket() {
      const res = await marketSwr.get("calendar", buildMarket);
      if (res.source === null) marketSwr.delete("calendar");
      return res;
    },
    async loadToken(key: string) {
      const res = await tokenSwr.get(key.trim(), () => buildToken(key.trim()));
      if (res.source === null) tokenSwr.delete(key.trim());
      return res;
    },
  };
}
