/**
 * Pool trades (design 4.1, the long-tail fallback): `/networks/solana/pools/{pool}/trades`
 * answers the pool's last 300 trades of the past 24 hours, newest first, without anomalous
 * trades (docs, read 2026-12-11). Each trade keeps what the prior-trade reference needs: its
 * slot (`block_number`), time, sender, mints and amounts. Amounts are decimal strings in whole
 * tokens, parsed exactly to ×1e18; GeckoTerminal's own price fields are not read. A response
 * with any unreadable trade is refused (bad_response): skipping one could hide the very trade
 * a fill would be priced from. Answers are kept 60 s in memory (single flight per query); the
 * pricer decides whether a series is final for a fill (fetchedAt − fill ≥ INDEX_LAG_MS).
 *
 * On Analyst, `/trades/range?from&to` asks for every trade in a window around the fill instead
 * (both ends inclusive, ISO minutes, UTC; at most 300 per page). A range answer that names a
 * next page is marked truncated: it may be missing the very trade a fill needs, so the pricer
 * uses no trade from it.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import { decimalToE18 } from "../decimal";
import type { CgPriority, CgResult } from "../types";

/** How long one answer serves later fills in the same pool. */
export const TRADES_TTL_MS = 60_000;

export interface PoolTrade {
  txHash: string;
  /** tx_from_address: who sent the transaction. */
  sender: string;
  /** block_number: the Solana slot. */
  slot: bigint;
  /** block_timestamp, whole seconds. */
  at: UnixMs;
  fromMint: Mint;
  toMint: Mint;
  /** Whole-token amounts ×1e18 (exact). */
  fromAmount: bigint;
  toAmount: bigint;
  anomalous: boolean;
}

export interface TradesQuery {
  pool: string;
  /** Analyst: every trade between these minutes (inclusive); else the pool's latest trades. */
  range?: { from: UnixMs; to: UnixMs };
}

export interface TradeSeries {
  query: TradesQuery;
  /** Oldest first (slot, then time). */
  trades: PoolTrade[];
  /** A range answer with more pages: not every trade in the window is here. */
  truncated: boolean;
  fetchedAt: UnixMs;
}

const MIN = 60_000;
/** Trades per range page (the documented maximum). */
export const RANGE_PAGE = 300;

/** `YYYY-MM-DDTHH:MM` in UTC, the documented ISO form. */
export function isoMinute(ms: number): string {
  return new Date(Math.floor(ms / MIN) * MIN).toISOString().slice(0, 16);
}

/**
 * The range a fill at `blockTime` asks for: from a minute before the longest step-back the
 * reference may take, to the minute after the fill. Minute-aligned, so fills close in time
 * share one cached answer.
 */
export function rangeFor(blockTime: number, maxAgeMs: number): { from: UnixMs; to: UnixMs } {
  return {
    from: unixMs(Math.floor((blockTime - maxAgeMs) / MIN) * MIN - MIN),
    to: unixMs(Math.ceil(blockTime / MIN) * MIN + MIN),
  };
}

export type TradesLoader = (
  query: TradesQuery,
  priority: CgPriority,
) => Promise<CgResult<TradeSeries>>;

export function tradesRequest(query: TradesQuery): CgCallRequest {
  const { range } = query;
  if (range === undefined) {
    return {
      host: "onchain",
      path: `/networks/solana/pools/${query.pool}/trades`,
      query: {},
      endpoint: "GT pool trades",
    };
  }
  return {
    host: "onchain",
    path: `/networks/solana/pools/${query.pool}/trades/range`,
    query: { from: isoMinute(range.from), to: isoMinute(range.to), per_page: String(RANGE_PAGE) },
    endpoint: "GT pool trades range",
  };
}

/** True when a range answer names a next page. */
export function hasNextPage(json: unknown): boolean {
  const cursor = record(record(json)?.["meta"])?.["next_cursor"];
  return typeof cursor === "string" && cursor !== "";
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function slotOf(value: unknown): bigint | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  if (typeof value === "string" && /^[1-9]\d{0,19}$/.test(value)) return BigInt(value);
  return null;
}

function mintOf(value: unknown): Mint | null {
  return typeof value === "string" && isAddress(value) ? toMint(value) : null;
}

function amountOf(value: unknown): bigint | null {
  return typeof value === "string" ? decimalToE18(value) : null;
}

/** One trade, or null when any field it needs is missing or malformed. */
export function tradeOf(item: unknown): PoolTrade | null {
  const a = record(record(item)?.["attributes"]);
  if (a === null) return null;
  const txHash = a["tx_hash"];
  const sender = a["tx_from_address"];
  const time = a["block_timestamp"];
  const slot = slotOf(a["block_number"]);
  const fromMint = mintOf(a["from_token_address"]);
  const toMint = mintOf(a["to_token_address"]);
  const fromAmount = amountOf(a["from_token_amount"]);
  const toAmount = amountOf(a["to_token_amount"]);
  const anomalous = a["is_anomalous"] ?? false;
  if (typeof txHash !== "string" || txHash === "" || typeof sender !== "string") return null;
  if (typeof time !== "string" || typeof anomalous !== "boolean") return null;
  const parsed = Date.parse(time);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  // Block times are whole seconds, like the fill's.
  const at = Math.floor(parsed / 1000) * 1000;
  if (slot === null || fromMint === null || toMint === null || fromMint === toMint) return null;
  if (fromAmount === null || toAmount === null) return null;
  return {
    txHash,
    sender,
    slot,
    at: unixMs(at),
    fromMint,
    toMint,
    fromAmount,
    toAmount,
    anomalous,
  };
}

/** Oldest first; null (bad_response) unless every trade is readable. */
export function parseTrades(json: unknown): PoolTrade[] | null {
  const data = record(json)?.["data"];
  if (!Array.isArray(data)) return null;
  const out: PoolTrade[] = [];
  for (const item of data) {
    const trade = tradeOf(item);
    if (trade === null) return null;
    out.push(trade);
  }
  out.sort((x, y) => (x.slot === y.slot ? x.at - y.at : x.slot < y.slot ? -1 : 1));
  return out;
}

export function tradesKey(query: TradesQuery): string {
  const { range } = query;
  return range === undefined ? query.pool : `${query.pool}|${range.from}|${range.to}`;
}

/** Kept 60 s, single-flight per query; failures are never kept. */
export function createTradesLoader(call: CgCall, clock: Clock): TradesLoader {
  const cache = createTtlCache<TradeSeries>(clock, 1_000);
  const flight = singleFlight<CgResult<TradeSeries>>();
  return (query, priority) => {
    const key = tradesKey(query);
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const result = await call(tradesRequest(query), priority);
      if (!result.ok) return { ok: false, reason: result.reason, retryAt: result.retryAt };
      const trades = parseTrades(result.json);
      if (trades === null) return { ok: false, reason: "bad_response", retryAt: null };
      const truncated = query.range !== undefined && hasNextPage(result.json);
      const series = { query, trades, truncated, fetchedAt: result.fetchedAt };
      cache.set(key, series, TRADES_TTL_MS);
      return { ok: true, value: series };
    });
  };
}
