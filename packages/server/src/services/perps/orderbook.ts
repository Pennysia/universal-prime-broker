/** Live L2 orderbook loader across all 6 perpetual venues (Pacifica, Phoenix, Bulk, Hyperliquid, Aster, Backpack). */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../../module";
import { BACKPACK_BASE_URL, backpackBookSymbol, parseBackpackBook } from "./adapters/backpack";
import { BULK_BASE_URL, bulkBookSymbol, parseBulkBook } from "./adapters/bulk";
import {
  asterBookSymbol,
  type ParsedL2Book,
  parseAsterBook,
  parseHyperliquidBook,
  parsePacificaBook,
  parsePhoenixBook,
  type RawBookLevel,
} from "./adapters/omnichain-book";
import { ASTER_BASE_URL, HYPERLIQUID_INFO_URL } from "./adapters/omnichain-parse";
import { fetchPacifica } from "./pacifica-http";
import { L2_PERPS_VENUES, type L2PerpsVenueId } from "./types";

export { type L2PerpsVenueId, parsePacificaBook, parsePhoenixBook };

export const PACIFICA_BOOK_BASE_URL = "https://api.pacifica.fi/api/v1";
export const PHOENIX_BOOK_BASE_URL = "https://perp-api.phoenix.trade";
export const ORDERBOOK_FRESH_MS = 600;
export const ORDERBOOK_STALE_MS = 4_000;
const BOOK_VENUE_TIMEOUT_MS = 3_500;
const MAX_LEVELS = 20;

export interface PerpsBookLevel {
  readonly price: number;
  readonly size: number;
  readonly total: number;
}

export interface PerpsOrderbookResponse {
  readonly symbol: string;
  readonly mode: "l2";
  readonly venue: string | null;
  readonly venues?: readonly L2PerpsVenueId[];
  readonly bids: readonly PerpsBookLevel[];
  readonly asks: readonly PerpsBookLevel[];
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  readonly observedAt: UnixMs | null;
  readonly source: string | null;
  readonly reason: string | null;
}

const SYMBOL_MAP: ReadonlyMap<string, string> = new Map(
  "BONK:kBONK KBONK:kBONK PEPE:kPEPE KPEPE:kPEPE SHIB:kSHIB KSHIB:kSHIB CBBTC:BTC WBTC:BTC WETH:ETH WSOL:SOL NVDAX:NVDA TSLAX:TSLA GOOGLX:GOOGL METAX:META HOODX:HOOD CRCLX:CRCL MSTRX:MSTR QQQX:QQQ SPYX:SP500 GLDX:XAU SLVX:XAG SKHY:SKHYNIX"
    .split(" ")
    .map((p) => p.split(":") as [string, string]),
);

const CLEAN_SYMBOL_RE = /^[A-Za-z0-9]{1,16}$/;

/** Normalizes user/token symbol to the exact casing expected by L2 perp venues. */
export function normalizeBookSymbol(raw: string): string | null {
  const trimmed = raw.trim().replace(/-PERP$/i, "");
  if (!CLEAN_SYMBOL_RE.test(trimmed)) return null;
  const upper = trimmed.toUpperCase();
  return SYMBOL_MAP.get(upper) ?? upper;
}

const roundClean = (v: number): number => Number(v.toPrecision(12));
const nonEmpty = (b: ParsedL2Book | null): ParsedL2Book | null =>
  b !== null && (b.bids.length > 0 || b.asks.length > 0) ? b : null;

function buildSide(levels: readonly RawBookLevel[], desc: boolean): PerpsBookLevel[] {
  const byPrice = new Map<number, number>();
  for (const lv of levels) byPrice.set(lv.price, (byPrice.get(lv.price) ?? 0) + lv.size);
  let cumulative = 0;
  return [...byPrice.entries()]
    .sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]))
    .slice(0, MAX_LEVELS)
    .map(([price, size]) => {
      const cleanSize = roundClean(size);
      cumulative = roundClean(cumulative + cleanSize);
      return { price, size: cleanSize, total: cumulative };
    });
}

const PARSERS: Readonly<Record<L2PerpsVenueId, (j: unknown) => ParsedL2Book | null>> = {
  pacifica: parsePacificaBook,
  phoenix: parsePhoenixBook,
  bulk: parseBulkBook,
  hyperliquid: parseHyperliquidBook,
  aster: parseAsterBook,
  backpack: parseBackpackBook,
};
export function consolidateBooks(
  symbol: string,
  books: readonly { venue: L2PerpsVenueId; book: ParsedL2Book }[],
  observedAt: UnixMs,
): PerpsOrderbookResponse {
  const bids = buildSide(
    books.flatMap((b) => b.book.bids),
    true,
  );
  const asks = buildSide(
    books.flatMap((b) => b.book.asks),
    false,
  );
  const [bestBid, bestAsk] = [bids[0]?.price ?? null, asks[0]?.price ?? null];
  const hasTwo = bestBid !== null && bestAsk !== null;
  const midPrice = hasTwo ? roundClean((bestBid + bestAsk) / 2) : null;
  const spreadBps =
    hasTwo && midPrice !== null && midPrice > 0
      ? Math.round(((bestAsk - bestBid) / midPrice) * 1_000_000) / 100
      : null;
  const venues = books.map((b) => b.venue);
  const venue = venues.join("+");
  return {
    symbol,
    mode: "l2",
    venue,
    venues,
    bids,
    asks,
    midPrice,
    spreadBps,
    observedAt,
    source: venue,
    reason: null,
  };
}
const emptyBook = (symbol: string, reason: string): PerpsOrderbookResponse => ({
  symbol,
  mode: "l2",
  venue: null,
  bids: [],
  asks: [],
  midPrice: null,
  spreadBps: null,
  observedAt: null,
  source: null,
  reason,
});
function createMemorySwr<V>(clock: Clock, maxAge: number): SwrCache<V> {
  const store = new Map<string, { value: V; storedAt: number }>();
  const fresh = (k: string) => {
    const hit = store.get(k);
    return hit && clock.now() - hit.storedAt < maxAge ? hit.value : undefined;
  };
  return {
    async get(key, load) {
      const hit = fresh(key);
      if (hit !== undefined) return hit;
      const value = await load(new AbortController().signal);
      store.set(key, { value, storedAt: clock.now() });
      return value;
    },
    peek: fresh,
    delete: (key) => void store.delete(key),
  };
}

export interface PerpsOrderbookOptions {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly cache?: SwrCacheFactory;
  readonly getLiveSnapshot?: (
    symbol: string,
    venue?: L2PerpsVenueId,
  ) => PerpsOrderbookResponse | null;
  readonly getLiveVenueBook?: (
    symbol: string,
    venue: L2PerpsVenueId,
  ) => { readonly book: ParsedL2Book; readonly observedAt: UnixMs } | null;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
  readonly bulkBaseUrl?: string;
  readonly hyperliquidInfoUrl?: string;
  readonly asterBaseUrl?: string;
  readonly backpackBaseUrl?: string;
}

export interface PerpsOrderbookLoader {
  load(
    symbol: string,
    venue?: L2PerpsVenueId,
    signal?: AbortSignal,
  ): Promise<PerpsOrderbookResponse>;
  loadRawVenues?(
    symbol: string,
    venues: readonly L2PerpsVenueId[],
    signal?: AbortSignal,
  ): Promise<readonly { readonly venue: L2PerpsVenueId; readonly book: ParsedL2Book }[]>;
}

export function createPerpsOrderbookLoader(options: PerpsOrderbookOptions): PerpsOrderbookLoader {
  const cache = options.cache
    ? options.cache.create<PerpsOrderbookResponse>("perps.orderbook", {
        freshMs: ORDERBOOK_FRESH_MS,
        staleMs: ORDERBOOK_STALE_MS,
        maxEntries: 120,
      })
    : createMemorySwr<PerpsOrderbookResponse>(
        options.clock,
        ORDERBOOK_FRESH_MS + ORDERBOOK_STALE_MS,
      );

  async function fetchOne(
    venue: L2PerpsVenueId,
    symbol: string,
    cacheSignal: AbortSignal,
  ): Promise<ParsedL2Book | null> {
    const ctrl = new AbortController();
    const signal = AbortSignal.any([cacheSignal, ctrl.signal]);
    const timer = globalThis.setTimeout(() => ctrl.abort(), BOOK_VENUE_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      const enc = encodeURIComponent(symbol);
      const urlByVenue: Record<L2PerpsVenueId, string> = {
        hyperliquid: options.hyperliquidInfoUrl ?? HYPERLIQUID_INFO_URL,
        pacifica: `${options.pacificaBaseUrl ?? PACIFICA_BOOK_BASE_URL}/book?symbol=${enc}`,
        phoenix: `${options.phoenixBaseUrl ?? PHOENIX_BOOK_BASE_URL}/v1/view/orderbook/${enc}`,
        bulk: `${options.bulkBaseUrl ?? BULK_BASE_URL}/l2book?type=l2book&coin=${encodeURIComponent(bulkBookSymbol(symbol))}`,
        backpack: `${options.backpackBaseUrl ?? BACKPACK_BASE_URL}/depth?symbol=${encodeURIComponent(backpackBookSymbol(symbol))}`,
        aster: `${options.asterBaseUrl ?? ASTER_BASE_URL}/fapi/v1/depth?symbol=${encodeURIComponent(asterBookSymbol(symbol))}&limit=20`,
      };
      const init: RequestInit =
        venue === "hyperliquid"
          ? {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify({ type: "l2Book", coin: symbol }),
              signal,
            }
          : { headers, signal };
      const url = urlByVenue[venue];
      const res =
        venue === "pacifica"
          ? await fetchPacifica(options.fetchFn, url, init, options.pacificaApiKey)
          : await options.fetchFn(url, init);
      return res.ok ? nonEmpty(PARSERS[venue](await res.json())) : null;
    } catch {
      return null;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return {
    async load(rawSymbol, venue, signal) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null) return emptyBook(rawSymbol, "invalid_symbol");
      if (signal?.aborted) return emptyBook(symbol, "no_orderbook");
      if (venue !== undefined) {
        const warm = options.getLiveSnapshot?.(symbol, venue) ?? null;
        if (warm !== null) return warm;
      }
      const key = `${venue ?? "all"}:${symbol}`;
      const shared = cache.get(key, async (cacheSignal) => {
        const targets: readonly L2PerpsVenueId[] = venue ? [venue] : L2_PERPS_VENUES;
        const settled = await Promise.all(
          targets.map(async (v) => ({
            venue: v,
            book:
              options.getLiveVenueBook?.(symbol, v)?.book ??
              (await fetchOne(v, symbol, cacheSignal)),
          })),
        );
        const valid = settled.filter(
          (e): e is { venue: L2PerpsVenueId; book: ParsedL2Book } => e.book !== null,
        );
        if (valid.length === 0) throw new Error("no_orderbook");
        return consolidateBooks(symbol, valid, options.clock.now());
      });
      if (signal === undefined) return shared.catch(() => emptyBook(symbol, "no_orderbook"));
      let onAbort: (() => void) | null = null;
      return new Promise<PerpsOrderbookResponse>((resolve, reject) => {
        onAbort = () => reject(new Error("aborted"));
        signal.addEventListener("abort", onAbort, { once: true });
        shared.then(resolve, reject);
      })
        .catch(() => {
          void shared.catch(() => {});
          return emptyBook(symbol, "no_orderbook");
        })
        .finally(() => {
          if (onAbort !== null) signal.removeEventListener("abort", onAbort);
        });
    },
    async loadRawVenues(rawSymbol, venues, signal) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null || signal?.aborted || venues.length === 0) return [];
      const sig = signal ?? new AbortController().signal;
      const settled = await Promise.all(
        venues.map(async (v) => ({ venue: v, book: await fetchOne(v, symbol, sig) })),
      );
      return settled.filter(
        (e): e is { venue: L2PerpsVenueId; book: ParsedL2Book } => e.book !== null,
      );
    },
  };
}
