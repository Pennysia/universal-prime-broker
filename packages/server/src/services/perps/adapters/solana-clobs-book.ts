/**
 * Pure L2 orderbook parsers and symbol mappers for Bullet, Imperial, and Velocity.
 * Strictly fail closed on halted, unreachable, or malformed payloads.
 */
import type { ParsedL2Book, RawBookLevel } from "./omnichain-book";

export const BULLET_BASE_URL = "https://tradingapi.bullet.xyz";
export const IMPERIAL_BASE_URL = "https://api.imperial.trade";
export const VELOCITY_DLOB_URL = "https://dlob.velocity.exchange";
export const VELOCITY_DATA_URL = "https://data.velocity.exchange";

const VELOCITY_PRICE_SCALE = 1_000_000;
const VELOCITY_BASE_SCALE = 1_000_000_000;

export const toPosNum = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export const toFiniteNum = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

export const bulletBookSymbol = (symbol: string): string => `${symbol.trim().toUpperCase()}-USD`;
export const imperialBookSymbol = (symbol: string): string => symbol.trim().toUpperCase();
export const velocityBookSymbol = (symbol: string): string => `${symbol.trim().toUpperCase()}-PERP`;

function parseTupleSide(raw: unknown): RawBookLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: RawBookLevel[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = toPosNum(row[0]);
    const size = toPosNum(row[1]);
    if (price !== null && size !== null) out.push({ price, size });
  }
  return out;
}

/** Parses Bullet `GET /fapi/v1/depth?symbol=<SYM>-USD&limit=20`. */
export function parseBulletBook(raw: unknown): ParsedL2Book | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const bids = parseTupleSide(obj["bids"]);
  const asks = parseTupleSide(obj["asks"]);
  return bids.length > 0 || asks.length > 0 ? { bids, asks } : null;
}

/** Parses Imperial `GET /api/v1/armada/orderbook?asset=<SYM>`; refuses halted/unreachable books. */
export function parseImperialBook(raw: unknown): ParsedL2Book | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (obj["venueReachable"] === false) return null;
  const halt = obj["halt"] as Record<string, unknown> | undefined;
  if (halt?.["halted"] === true) return null;
  const parseSide = (arr: unknown): RawBookLevel[] => {
    if (!Array.isArray(arr)) return [];
    const out: RawBookLevel[] = [];
    for (const item of arr) {
      if (typeof item !== "object" || item === null) continue;
      const r = item as Record<string, unknown>;
      const price = toPosNum(r["price"]);
      const size = toPosNum(r["size"]);
      if (price !== null && size !== null) out.push({ price, size });
    }
    return out;
  };
  const bids = parseSide(obj["bids"]);
  const asks = parseSide(obj["asks"]);
  return bids.length > 0 || asks.length > 0 ? { bids, asks } : null;
}

/** Parses Velocity `GET /l2?marketName=<SYM>-PERP&depth=20` (1e6 price, 1e9 base size). */
export function parseVelocityBook(raw: unknown): ParsedL2Book | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const parseSide = (arr: unknown): RawBookLevel[] => {
    if (!Array.isArray(arr)) return [];
    const out: RawBookLevel[] = [];
    for (const item of arr) {
      if (typeof item !== "object" || item === null) continue;
      const r = item as Record<string, unknown>;
      const rawPx = toPosNum(r["price"]);
      const rawSz = toPosNum(r["size"]);
      if (rawPx === null || rawSz === null) continue;
      const price = rawPx / VELOCITY_PRICE_SCALE;
      const size = rawSz / VELOCITY_BASE_SCALE;
      if (price > 0 && size > 0) out.push({ price, size });
    }
    return out;
  };
  const bids = parseSide(obj["bids"]);
  const asks = parseSide(obj["asks"]);
  return bids.length > 0 || asks.length > 0 ? { bids, asks } : null;
}
