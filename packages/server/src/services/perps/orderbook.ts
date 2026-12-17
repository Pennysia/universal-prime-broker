/** Live L2 orderbook loader across all 9 perpetual CLOB venues with stale-tagged last-healthy fallback. */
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
} from "./adapters/omnichain-book";
import { ASTER_BASE_URL, HYPERLIQUID_INFO_URL } from "./adapters/omnichain-parse";
import {
  BULLET_BASE_URL,
  bulletBookSymbol,
  IMPERIAL_BASE_URL,
  imperialBookSymbol,
  parseBulletBook,
  parseImperialBook,
  parseVelocityBook,
  VELOCITY_DLOB_URL,
  velocityBookSymbol,
} from "./adapters/solana-clobs";
import {
  consolidateBooks,
  type PerpsBookLevel,
  type PerpsBookVenueStat,
  type PerpsOrderbookResponse,
  type VenueBookInput,
} from "./book-merge";
import { fetchPacifica } from "./pacifica-http";
import { L2_PERPS_VENUES, type L2PerpsVenueId } from "./types";

export {
  consolidateBooks,
  type L2PerpsVenueId,
  type PerpsBookLevel,
  type PerpsBookVenueStat,
  type PerpsOrderbookResponse,
  parsePacificaBook,
  parsePhoenixBook,
};

export const PACIFICA_BOOK_BASE_URL = "https://api.pacifica.fi/api/v1";
export const PHOENIX_BOOK_BASE_URL = "https://perp-api.phoenix.trade";
export const ORDERBOOK_FRESH_MS = 600;
export const ORDERBOOK_STALE_MS = 4_000;
const BOOK_VENUE_TIMEOUT_MS = 3_500;
const LAST_HEALTHY_TTL_MS = 30_000;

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

const nonEmpty = (b: ParsedL2Book | null): ParsedL2Book | null =>
  b !== null && (b.bids.length > 0 || b.asks.length > 0) ? b : null;

const PARSERS: Readonly<Record<L2PerpsVenueId, (j: unknown) => ParsedL2Book | null>> = {
  pacifica: parsePacificaBook,
  phoenix: parsePhoenixBook,
  bulk: parseBulkBook,
  bullet: parseBulletBook,
  imperial: parseImperialBook,
  velocity: parseVelocityBook,
  hyperliquid: parseHyperliquidBook,
  aster: parseAsterBook,
  backpack: parseBackpackBook,
};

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
  readonly getAllowedVenues?: () => readonly L2PerpsVenueId[];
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
  readonly bulletBaseUrl?: string;
  readonly imperialBaseUrl?: string;
  readonly velocityDlobUrl?: string;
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
  ): Promise<readonly VenueBookInput[]>;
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
  const lastHealthy = new Map<string, { book: ParsedL2Book; at: number }>();
  const fallbackFromCache = (key: string, start: number) => {
    const now = options.clock.now();
    const prev = lastHealthy.get(key);
    const fresh = prev !== undefined && now - prev.at < LAST_HEALTHY_TTL_MS;
    return { book: fresh ? prev.book : null, latencyMs: Math.max(0, now - start), stale: fresh };
  };

  async function fetchOne(
    venue: L2PerpsVenueId,
    symbol: string,
    cacheSignal: AbortSignal,
  ): Promise<{ book: ParsedL2Book | null; latencyMs: number; stale: boolean }> {
    const start = options.clock.now();
    const ctrl = new AbortController();
    const signal = AbortSignal.any([cacheSignal, ctrl.signal]);
    const timer = globalThis.setTimeout(() => ctrl.abort(), BOOK_VENUE_TIMEOUT_MS);
    const key = `${venue}:${symbol}`;
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      const enc = encodeURIComponent(symbol);
      const urlByVenue: Record<L2PerpsVenueId, string> = {
        hyperliquid: options.hyperliquidInfoUrl ?? HYPERLIQUID_INFO_URL,
        pacifica: `${options.pacificaBaseUrl ?? PACIFICA_BOOK_BASE_URL}/book?symbol=${enc}`,
        phoenix: `${options.phoenixBaseUrl ?? PHOENIX_BOOK_BASE_URL}/v1/view/orderbook/${enc}`,
        bulk: `${options.bulkBaseUrl ?? BULK_BASE_URL}/l2book?type=l2book&coin=${encodeURIComponent(bulkBookSymbol(symbol))}`,
        bullet: `${(options.bulletBaseUrl ?? BULLET_BASE_URL).replace(/\/+$/, "")}/fapi/v1/depth?symbol=${encodeURIComponent(bulletBookSymbol(symbol))}&limit=20`,
        imperial: `${(options.imperialBaseUrl ?? IMPERIAL_BASE_URL).replace(/\/+$/, "")}/api/v1/armada/orderbook?asset=${encodeURIComponent(imperialBookSymbol(symbol))}`,
        velocity: `${(options.velocityDlobUrl ?? VELOCITY_DLOB_URL).replace(/\/+$/, "")}/l2?marketName=${encodeURIComponent(velocityBookSymbol(symbol))}&depth=20`,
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
      const parsed = res.ok ? nonEmpty(PARSERS[venue](await res.json())) : null;
      const now = options.clock.now();
      const latencyMs = Math.max(0, now - start);
      if (parsed !== null) {
        lastHealthy.set(key, { book: parsed, at: now });
        return { book: parsed, latencyMs, stale: false };
      }
      return fallbackFromCache(key, start);
    } catch {
      return fallbackFromCache(key, start);
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return {
    async load(rawSymbol, venue, signal) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null) return emptyBook(rawSymbol, "invalid_symbol");
      if (signal?.aborted) return emptyBook(symbol, "no_orderbook");
      const allowed = options.getAllowedVenues ? options.getAllowedVenues() : L2_PERPS_VENUES;
      if (venue !== undefined && !allowed.includes(venue))
        return emptyBook(symbol, "venue_disabled");
      if (venue === undefined && allowed.length === 0) return emptyBook(symbol, "no_orderbook");
      if (venue !== undefined) {
        const warm = options.getLiveSnapshot?.(symbol, venue) ?? null;
        if (warm !== null) return warm;
      }
      const key = `${venue ?? allowed.join("+")}:${symbol}`;
      const shared = cache.get(key, async (cacheSignal) => {
        const targets: readonly L2PerpsVenueId[] = venue ? [venue] : allowed;
        const settled = await Promise.all(
          targets.map(async (v) => {
            const live = options.getLiveVenueBook?.(symbol, v);
            if (live !== null && live !== undefined) {
              return { venue: v, book: live.book, latencyMs: 0, stale: false };
            }
            const fetched = await fetchOne(v, symbol, cacheSignal);
            return { venue: v, ...fetched };
          }),
        );
        const valid: VenueBookInput[] = [];
        const failedStats: PerpsBookVenueStat[] = [];
        for (const e of settled) {
          if (e.book !== null) {
            valid.push({ venue: e.venue, book: e.book, latencyMs: e.latencyMs, stale: e.stale });
          } else {
            failedStats.push({
              venue: e.venue,
              healthy: false,
              latencyMs: e.latencyMs,
              stale: false,
              bestBid: null,
              bestAsk: null,
            });
          }
        }
        if (valid.length === 0) throw new Error("no_orderbook");
        return consolidateBooks(symbol, valid, options.clock.now(), failedStats);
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
        venues.map(async (v) => ({ venue: v, ...(await fetchOne(v, symbol, sig)) })),
      );
      return settled
        .filter((e): e is typeof e & { book: ParsedL2Book } => e.book !== null)
        .map(({ venue: v, book, latencyMs, stale }) => ({ venue: v, book, latencyMs, stale }));
    },
  };
}
