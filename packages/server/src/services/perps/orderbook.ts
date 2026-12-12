/**
 * Live L2 orderbook loader for perpetual venues (Pacifica, Phoenix Perps, Hyperliquid, Aster).
 * Strictly zero synthesized levels: fetches real L2 bids/asks, caches with short in-memory SWR
 * (`freshMs: 3_000, staleMs: 10_000`), and fails closed with empty sides and a reason on error.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  asterBookSymbol,
  type ParsedL2Book,
  parseAsterBook,
  parseHyperliquidBook,
  type RawBookLevel,
} from "./adapters/omnichain-book";
import { ASTER_BASE_URL, HYPERLIQUID_INFO_URL } from "./adapters/omnichain-parse";
import { L2_PERPS_VENUES, type L2PerpsVenueId } from "./types";

export type { L2PerpsVenueId };

export const PACIFICA_BOOK_BASE_URL = "https://api.pacifica.fi/api/v1";
export const PHOENIX_BOOK_BASE_URL = "https://perp-api.phoenix.trade";
export const ORDERBOOK_FRESH_MS = 3_000;
export const ORDERBOOK_STALE_MS = 10_000;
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
  (
    "BONK:kBONK KBONK:kBONK PEPE:kPEPE KPEPE:kPEPE SHIB:kSHIB KSHIB:kSHIB " +
    "CBBTC:BTC WBTC:BTC WETH:ETH WSOL:SOL NVDAX:NVDA TSLAX:TSLA GOOGLX:GOOGL " +
    "METAX:META HOODX:HOOD CRCLX:CRCL MSTRX:MSTR QQQX:QQQ SPYX:SP500 " +
    "GLDX:XAU SLVX:XAG SKHY:SKHYNIX"
  )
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

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const posNum = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const roundClean = (v: number): number => Number(v.toPrecision(12));
const nonEmpty = (b: ParsedL2Book | null): ParsedL2Book | null =>
  b !== null && (b.bids.length > 0 || b.asks.length > 0) ? b : null;

function parseSide(
  rows: unknown,
  read: (r: unknown) => [unknown, unknown] | null,
): RawBookLevel[] | null {
  if (!Array.isArray(rows)) return null;
  const out: RawBookLevel[] = [];
  for (const row of rows) {
    const pair = read(row);
    const price = pair ? posNum(pair[0]) : null;
    const size = pair ? posNum(pair[1]) : null;
    if (price === null || size === null) return null;
    out.push({ price, size });
  }
  return out;
}

/** Parses Pacifica `GET /api/v1/book?symbol=<SYM>` payload (`data.l: [bids, asks]`). */
export function parsePacificaBook(json: unknown): ParsedL2Book | null {
  const l = asObj(asObj(json)?.["data"])?.["l"];
  if (!Array.isArray(l) || l.length < 2) return null;
  const read = (r: unknown): [unknown, unknown] | null => {
    const o = asObj(r);
    return o ? [o["p"], o["a"]] : null;
  };
  const [bids, asks] = [parseSide(l[0], read), parseSide(l[1], read)];
  return bids && asks ? nonEmpty({ bids, asks }) : null;
}

/** Parses Phoenix Perps `GET /v1/view/orderbook/{symbol}` (`bids: [[price, size]], asks`). */
export function parsePhoenixBook(json: unknown): ParsedL2Book | null {
  const o = asObj(json);
  const read = (r: unknown): [unknown, unknown] | null =>
    Array.isArray(r) && r.length >= 2 ? [r[0], r[1]] : null;
  const [bids, asks] = [parseSide(o?.["bids"], read), parseSide(o?.["asks"], read)];
  return bids && asks ? nonEmpty({ bids, asks }) : null;
}

function buildSide(levels: readonly RawBookLevel[], desc: boolean): PerpsBookLevel[] {
  const byPrice = new Map<number, number>();
  for (const lv of levels) byPrice.set(lv.price, (byPrice.get(lv.price) ?? 0) + lv.size);
  const sorted = [...byPrice.entries()]
    .sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]))
    .slice(0, MAX_LEVELS);
  let cumulative = 0;
  return sorted.map(([price, size]) => {
    const cleanSize = roundClean(size);
    cumulative = roundClean(cumulative + cleanSize);
    return { price, size: cleanSize, total: cumulative };
  });
}

const PARSERS: Readonly<Record<L2PerpsVenueId, (j: unknown) => ParsedL2Book | null>> = {
  pacifica: parsePacificaBook,
  phoenix: parsePhoenixBook,
  hyperliquid: parseHyperliquidBook,
  aster: parseAsterBook,
};

function consolidateBooks(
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
  const fresh = (key: string) => {
    const hit = store.get(key);
    return hit !== undefined && clock.now() - hit.storedAt < maxAge ? hit.value : undefined;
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
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
  readonly hyperliquidInfoUrl?: string;
  readonly asterBaseUrl?: string;
}

export interface PerpsOrderbookLoader {
  load(
    symbol: string,
    venue?: L2PerpsVenueId,
    signal?: AbortSignal,
  ): Promise<PerpsOrderbookResponse>;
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
    signal: AbortSignal,
  ): Promise<ParsedL2Book | null> {
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      const enc = encodeURIComponent(symbol);
      let init: RequestInit = { headers, signal };
      let url: string;
      if (venue === "hyperliquid") {
        url = options.hyperliquidInfoUrl ?? HYPERLIQUID_INFO_URL;
        headers["content-type"] = "application/json";
        init = {
          method: "POST",
          headers,
          body: JSON.stringify({ type: "l2Book", coin: symbol }),
          signal,
        };
      } else if (venue === "pacifica") {
        url = `${options.pacificaBaseUrl ?? PACIFICA_BOOK_BASE_URL}/book?symbol=${enc}`;
        if (options.pacificaApiKey != null) headers["PF-API-KEY"] = options.pacificaApiKey.reveal();
      } else if (venue === "phoenix") {
        url = `${options.phoenixBaseUrl ?? PHOENIX_BOOK_BASE_URL}/v1/view/orderbook/${enc}`;
      } else {
        const sym = encodeURIComponent(asterBookSymbol(symbol));
        url = `${options.asterBaseUrl ?? ASTER_BASE_URL}/fapi/v1/depth?symbol=${sym}&limit=20`;
      }
      const res = await options.fetchFn(url, init);
      return res.ok ? nonEmpty(PARSERS[venue](await res.json())) : null;
    } catch {
      return null;
    }
  }

  return {
    async load(rawSymbol, venue, signal) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null) return emptyBook(rawSymbol, "invalid_symbol");
      const key = `${venue ?? "all"}:${symbol}`;
      try {
        return await cache.get(key, async (cacheSignal) => {
          const combined = signal ? AbortSignal.any([signal, cacheSignal]) : cacheSignal;
          const targets: readonly L2PerpsVenueId[] = venue ? [venue] : L2_PERPS_VENUES;
          const settled = await Promise.all(
            targets.map(async (v) => ({ venue: v, book: await fetchOne(v, symbol, combined) })),
          );
          const valid = settled.filter(
            (e): e is { venue: L2PerpsVenueId; book: ParsedL2Book } => e.book !== null,
          );
          if (valid.length === 0) throw new Error("no_orderbook");
          return consolidateBooks(symbol, valid, options.clock.now());
        });
      } catch {
        return emptyBook(symbol, "no_orderbook");
      }
    },
  };
}
