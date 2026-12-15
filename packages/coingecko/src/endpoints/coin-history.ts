/**
 * CoinGecko Demo+ historical daily snapshot valuation loader (memory-only <= 24 h):
 * - `GET /coins/{id}/history?date={dd-mm-yyyy}&localization=false` (TTL 6 h)
 * Enforces strict `dd-mm-yyyy` calendar date validation; single-flight dedup; failures never cached.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const COIN_HISTORY_TTL_MS = 6 * 60 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const DATE_RE = /^(\d{2})-(\d{2})-(\d{4})$/;
const MIN_YEAR = 2009;
const MAX_YEAR = 2100;

export interface CoinHistorySnapshot {
  readonly coinId: string;
  readonly symbol: string;
  readonly name: string;
  readonly date: string;
  readonly priceUsd: number | null;
  readonly priceBtc: number | null;
  readonly priceEth: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly observedAt: UnixMs;
}

export type CoinHistoryLoader = (
  coinId: string,
  dateDdMmYyyy: string,
  priority?: CgPriority,
) => Promise<CgResult<CoinHistorySnapshot>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const pos = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Validates strict `dd-mm-yyyy` format and real UTC calendar date (2009-2100). */
export function isValidHistoryDate(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (m === null) return false;
  const day = Number.parseInt(m[1] ?? "", 10);
  const month = Number.parseInt(m[2] ?? "", 10);
  const year = Number.parseInt(m[3] ?? "", 10);
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function coinHistoryRequest(coinId: string, dateDdMmYyyy: string): CgCallRequest {
  if (!isValidHistoryDate(dateDdMmYyyy)) {
    throw new RangeError("coinHistory: date must be a valid dd-mm-yyyy calendar date");
  }
  const id = encodeURIComponent(coinId);
  return {
    host: "coins",
    path: `/coins/${id}/history`,
    query: { date: dateDdMmYyyy, localization: "false" },
    endpoint: "CG coins/{id}/history",
  };
}

/** Parses `/coins/{id}/history` snapshot; missing market_data stays null, never 0. */
export function parseCoinHistory(
  coinId: string,
  dateDdMmYyyy: string,
  json: unknown,
  observedAt: UnixMs,
): CoinHistorySnapshot | null {
  const root = rec(json);
  const id = str(root?.["id"]);
  const symbol = str(root?.["symbol"]);
  const name = str(root?.["name"]);
  if (root === null || id === null || symbol === null || name === null) return null;
  const md = rec(root["market_data"]);
  const prices = rec(md?.["current_price"]);
  const mcap = rec(md?.["market_cap"]);
  const vol = rec(md?.["total_volume"]);
  return {
    coinId,
    symbol: symbol.toUpperCase(),
    name,
    date: dateDdMmYyyy,
    priceUsd: pos(prices?.["usd"]),
    priceBtc: pos(prices?.["btc"]),
    priceEth: pos(prices?.["eth"]),
    marketCapUsd: nonNeg(mcap?.["usd"]),
    volume24hUsd: nonNeg(vol?.["usd"]),
    observedAt,
  };
}

export function createCoinHistoryLoader(call: CgCall, clock: Clock): CoinHistoryLoader {
  const cache = createTtlCache<CoinHistorySnapshot>(clock, 256);
  const flight = singleFlight<CgResult<CoinHistorySnapshot>>();
  return (coinId, dateDdMmYyyy, priority = "interactive") => {
    const cleanId = coinId.trim().toLowerCase();
    const cleanDate = dateDdMmYyyy.trim();
    if (!COIN_ID_RE.test(cleanId)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    if (!isValidHistoryDate(cleanDate)) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key = `${cleanId}:${cleanDate}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(coinHistoryRequest(cleanId, cleanDate), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseCoinHistory(cleanId, cleanDate, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, COIN_HISTORY_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
