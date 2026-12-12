/**
 * Pure L2 orderbook parsers for omnichain perp venues (Hyperliquid and Aster).
 * Strictly validates positive finite prices & sizes; malformed responses fail closed to `null`.
 */

export interface RawBookLevel {
  readonly price: number;
  readonly size: number;
}

export interface ParsedL2Book {
  readonly bids: readonly RawBookLevel[];
  readonly asks: readonly RawBookLevel[];
}

const ASTER_1000_MAP: Readonly<Record<string, string>> = {
  KBONK: "1000BONKUSDT",
  KPEPE: "1000PEPEUSDT",
  KSHIB: "1000SHIBUSDT",
};

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function posNum(v: unknown): number | null {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Maps a canonical perp symbol (e.g. `SOL`, `kBONK`) to Aster's futures depth symbol (`SOLUSDT`, `1000BONKUSDT`). */
export function asterBookSymbol(symbol: string): string {
  const clean = symbol
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "");
  const mapped = ASTER_1000_MAP[clean];
  if (mapped !== undefined) return mapped;
  return clean.endsWith("USDT") ? clean : `${clean}USDT`;
}

/** Parses Hyperliquid `POST /info` `{ type: "l2Book", coin }` (`levels: [bids, asks]` with `{ px, sz }`). */
export function parseHyperliquidBook(json: unknown): ParsedL2Book | null {
  const levels = asObj(json)?.["levels"];
  if (!Array.isArray(levels) || levels.length < 2) return null;
  const rawBids = levels[0];
  const rawAsks = levels[1];
  if (!Array.isArray(rawBids) || !Array.isArray(rawAsks)) return null;

  const parseSide = (side: unknown[]): RawBookLevel[] => {
    const out: RawBookLevel[] = [];
    for (const row of side) {
      const obj = asObj(row);
      const price = posNum(obj?.["px"]);
      const size = posNum(obj?.["sz"]);
      if (price !== null && size !== null) out.push({ price, size });
    }
    return out;
  };

  return {
    bids: parseSide(rawBids).sort((a, b) => b.price - a.price),
    asks: parseSide(rawAsks).sort((a, b) => a.price - b.price),
  };
}

/** Parses Aster `GET /fapi/v1/depth` (`bids: [[price, size]], asks: [[price, size]]`). */
export function parseAsterBook(json: unknown): ParsedL2Book | null {
  const obj = asObj(json);
  const rawBids = obj?.["bids"];
  const rawAsks = obj?.["asks"];
  if (!Array.isArray(rawBids) || !Array.isArray(rawAsks)) return null;

  const parseSide = (side: unknown[]): RawBookLevel[] => {
    const out: RawBookLevel[] = [];
    for (const row of side) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const price = posNum(row[0]);
      const size = posNum(row[1]);
      if (price !== null && size !== null) out.push({ price, size });
    }
    return out;
  };

  return {
    bids: parseSide(rawBids).sort((a, b) => b.price - a.price),
    asks: parseSide(rawAsks).sort((a, b) => a.price - b.price),
  };
}

function parseStrictSide(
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

const nonEmptyBook = (b: ParsedL2Book | null): ParsedL2Book | null =>
  b !== null && (b.bids.length > 0 || b.asks.length > 0) ? b : null;

/** Parses Pacifica `GET /api/v1/book?symbol=<SYM>` payload (`data.l: [bids, asks]`). */
export function parsePacificaBook(json: unknown): ParsedL2Book | null {
  const l = asObj(asObj(json)?.["data"])?.["l"];
  if (!Array.isArray(l) || l.length < 2) return null;
  const read = (r: unknown): [unknown, unknown] | null => {
    const o = asObj(r);
    return o ? [o["p"], o["a"]] : null;
  };
  const [bids, asks] = [parseStrictSide(l[0], read), parseStrictSide(l[1], read)];
  return bids && asks ? nonEmptyBook({ bids, asks }) : null;
}

/** Parses Phoenix Perps `GET /v1/view/orderbook/{symbol}` (`bids: [[price, size]], asks`). */
export function parsePhoenixBook(json: unknown): ParsedL2Book | null {
  const o = asObj(json);
  const read = (r: unknown): [unknown, unknown] | null =>
    Array.isArray(r) && r.length >= 2 ? [r[0], r[1]] : null;
  const [bids, asks] = [parseStrictSide(o?.["bids"], read), parseStrictSide(o?.["asks"], read)];
  return bids && asks ? nonEmptyBook({ bids, asks }) : null;
}
