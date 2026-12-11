/**
 * Live L2 orderbook loader for Solana perpetual venues (Pacifica & Phoenix Perps).
 * Strictly zero synthesized levels: fetches real L2 bids/asks, caches with short in-memory SWR
 * (`freshMs: 3_000, staleMs: 10_000`), and fails closed with empty sides and a reason on error.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../../module";

export const PACIFICA_BOOK_BASE_URL = "https://api.pacifica.fi/api/v1";
export const PHOENIX_BOOK_BASE_URL = "https://perp-api.phoenix.trade";
export const ORDERBOOK_FRESH_MS = 3_000;
export const ORDERBOOK_STALE_MS = 10_000;
const MAX_LEVELS = 20;

export type L2PerpsVenueId = "pacifica" | "phoenix";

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

interface RawLevel {
  price: number;
  size: number;
}
interface ParsedBook {
  bids: RawLevel[];
  asks: RawLevel[];
}

const SYMBOL_MAP: Readonly<Record<string, string>> = {
  BONK: "kBONK",
  KBONK: "kBONK",
  PEPE: "kPEPE",
  KPEPE: "kPEPE",
  SHIB: "kSHIB",
  KSHIB: "kSHIB",
  CBBTC: "BTC",
  WBTC: "BTC",
  WETH: "ETH",
  WSOL: "SOL",
  NVDAX: "NVDA",
  TSLAX: "TSLA",
  GOOGLX: "GOOGL",
  METAX: "META",
  HOODX: "HOOD",
  CRCLX: "CRCL",
  MSTRX: "MSTR",
  QQQX: "QQQ",
  SPYX: "SP500",
  GLDX: "XAU",
  SLVX: "XAG",
  SKHY: "SKHYNIX",
};

const CLEAN_SYMBOL_RE = /^[A-Za-z0-9]{1,16}$/;

/** Normalizes user/token symbol to the exact casing expected by Pacifica & Phoenix Perps. */
export function normalizeBookSymbol(raw: string): string | null {
  const trimmed = raw.trim().replace(/-PERP$/i, "");
  if (!CLEAN_SYMBOL_RE.test(trimmed)) return null;
  const upper = trimmed.toUpperCase();
  return SYMBOL_MAP[upper] ?? upper;
}

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const posNum = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const roundClean = (value: number): number => Number(value.toPrecision(12));

function parseRows(rows: unknown, read: (row: unknown) => RawLevel | null): RawLevel[] | null {
  if (!Array.isArray(rows)) return null;
  const out: RawLevel[] = [];
  for (const row of rows) {
    const level = read(row);
    if (level === null) return null;
    out.push(level);
  }
  return out;
}

/** Parses Pacifica `GET /api/v1/book?symbol=<SYM>` payload (`data.l: [bids, asks]`). */
export function parsePacificaBook(json: unknown): ParsedBook | null {
  const levels = asObj(asObj(json)?.["data"])?.["l"];
  if (!Array.isArray(levels) || levels.length < 2) return null;
  const read = (row: unknown): RawLevel | null => {
    const o = asObj(row);
    const price = posNum(o?.["p"]);
    const size = posNum(o?.["a"]);
    return price !== null && size !== null ? { price, size } : null;
  };
  const bids = parseRows(levels[0], read);
  const asks = parseRows(levels[1], read);
  if (bids === null || asks === null || (bids.length === 0 && asks.length === 0)) return null;
  return { bids, asks };
}

/** Parses Phoenix Perps `GET /v1/view/orderbook/{symbol}` (`bids: [[price, size]], asks`). */
export function parsePhoenixBook(json: unknown): ParsedBook | null {
  const obj = asObj(json);
  const read = (row: unknown): RawLevel | null => {
    if (!Array.isArray(row) || row.length < 2) return null;
    const price = posNum(row[0]);
    const size = posNum(row[1]);
    return price !== null && size !== null ? { price, size } : null;
  };
  const bids = parseRows(obj?.["bids"], read);
  const asks = parseRows(obj?.["asks"], read);
  if (bids === null || asks === null || (bids.length === 0 && asks.length === 0)) return null;
  return { bids, asks };
}

function buildSide(levels: readonly RawLevel[], desc: boolean): PerpsBookLevel[] {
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

function consolidateBooks(
  symbol: string,
  books: readonly { venue: L2PerpsVenueId; book: ParsedBook }[],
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
  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const midPrice =
    bestBid !== null && bestAsk !== null ? roundClean((bestBid + bestAsk) / 2) : null;
  const spreadBps =
    bestBid !== null && bestAsk !== null && midPrice !== null && midPrice > 0
      ? Math.round(((bestAsk - bestBid) / midPrice) * 10_000 * 100) / 100
      : null;
  const venueIds = books.map((b) => b.venue);
  const label = venueIds.join("+");
  return {
    symbol,
    mode: "l2",
    venue: label,
    venues: venueIds,
    bids,
    asks,
    midPrice,
    spreadBps,
    observedAt,
    source: label,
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
  return {
    async get(key, load) {
      const hit = store.get(key);
      if (hit !== undefined && clock.now() - hit.storedAt < maxAge) return hit.value;
      const value = await load(new AbortController().signal);
      store.set(key, { value, storedAt: clock.now() });
      return value;
    },
    peek(key) {
      const hit = store.get(key);
      return hit === undefined || clock.now() - hit.storedAt >= maxAge ? undefined : hit.value;
    },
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
}

export interface PerpsOrderbookLoader {
  load(
    symbol: string,
    venue?: L2PerpsVenueId,
    signal?: AbortSignal,
  ): Promise<PerpsOrderbookResponse>;
}

export function createPerpsOrderbookLoader(options: PerpsOrderbookOptions): PerpsOrderbookLoader {
  const cache =
    options.cache !== undefined
      ? options.cache.create<PerpsOrderbookResponse>("perps.orderbook", {
          freshMs: ORDERBOOK_FRESH_MS,
          staleMs: ORDERBOOK_STALE_MS,
          maxEntries: 120,
        })
      : createMemorySwr<PerpsOrderbookResponse>(
          options.clock,
          ORDERBOOK_FRESH_MS + ORDERBOOK_STALE_MS,
        );

  async function fetchOne(venue: L2PerpsVenueId, symbol: string, signal: AbortSignal) {
    const pacBase = options.pacificaBaseUrl ?? PACIFICA_BOOK_BASE_URL;
    const phxBase = options.phoenixBaseUrl ?? PHOENIX_BOOK_BASE_URL;
    const url =
      venue === "pacifica"
        ? `${pacBase}/book?symbol=${encodeURIComponent(symbol)}`
        : `${phxBase}/v1/view/orderbook/${encodeURIComponent(symbol)}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (venue === "pacifica" && options.pacificaApiKey != null) {
      headers["PF-API-KEY"] = options.pacificaApiKey.reveal();
    }
    try {
      const res = await options.fetchFn(url, { headers, signal });
      if (!res.ok) return null;
      const json: unknown = await res.json();
      return venue === "pacifica" ? parsePacificaBook(json) : parsePhoenixBook(json);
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
          const targets: readonly L2PerpsVenueId[] = venue ? [venue] : ["pacifica", "phoenix"];
          const settled = await Promise.all(
            targets.map(async (v) => ({ venue: v, book: await fetchOne(v, symbol, combined) })),
          );
          const valid = settled.filter(
            (e): e is { venue: L2PerpsVenueId; book: ParsedBook } => e.book !== null,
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
