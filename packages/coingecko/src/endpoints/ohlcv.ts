/**
 * Pool OHLCV (design 4.1, spikes F3-F5): `/networks/solana/pools/{pool}/ohlcv/{minute|second}`
 * with aggregate=1, before_timestamp, limit, currency and `token={mint}` on every call.
 * GeckoTerminal swaps base and quote so the `token` mint is the response's `meta.base`; we
 * refuse any response where it is not (C1), so a price is never read upside down. Timestamps
 * are period starts; `open` is the previous close and never treated as a trade.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { CgCall, CgCallRequest } from "../call";
import { parsePrice } from "../decimal";
import type { Candle, CandleQuery, CandleSeries, CgPriority, CgResult, Timeframe } from "../types";

export const MAX_CANDLES_PER_CALL = 1000;

export const INTERVAL_MS: Readonly<Record<Timeframe, number>> = { second: 1_000, minute: 60_000 };

export function ohlcvRequest(query: CandleQuery): CgCallRequest {
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_CANDLES_PER_CALL) {
    throw new RangeError("ohlcv: limit must be 1..1000");
  }
  return {
    host: "onchain",
    path: `/networks/solana/pools/${query.pool}/ohlcv/${query.timeframe}`,
    query: {
      aggregate: "1",
      before_timestamp: String(Math.floor(query.beforeMs / 1000)),
      limit: String(query.limit),
      currency: query.currency,
      token: query.token,
    },
    endpoint: `GT pool OHLCV ${query.timeframe}`,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function addressOf(side: unknown): Mint | null {
  const address = record(side)?.["address"];
  return typeof address === "string" && isAddress(address) ? toMint(address) : null;
}

function volumeOf(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? raw : null;
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function candleOf(row: unknown, intervalMs: number): Candle | null {
  if (!Array.isArray(row) || row.length < 5) return null;
  const [t, o, h, l, c, v] = row as unknown[];
  if (typeof t !== "number" || !Number.isSafeInteger(t) || t <= 0) return null;
  const start = t * 1000;
  if (start % intervalMs !== 0) return null;
  const prices = [o, h, l, c].map(parsePrice);
  const [open, high, low, close] = prices;
  if (open === undefined || high === undefined || low === undefined || close === undefined) {
    return null;
  }
  if (!open.ok || !high.ok || !low.ok || !close.ok) return null;
  if (low.value > high.value || close.value < low.value || close.value > high.value) return null;
  return {
    start: unixMs(start),
    open: open.value,
    high: high.value,
    low: low.value,
    close: close.value,
    volume: volumeOf(v),
  };
}

/** Null (bad_response) unless meta.base is the requested token and every row is sound. */
export function parseOhlcv(
  json: unknown,
  query: CandleQuery,
  fetchedAt: UnixMs,
): CandleSeries | null {
  const body = record(json);
  const meta = record(body?.["meta"]);
  const base = addressOf(meta?.["base"]);
  if (base === null || base !== query.token) return null;
  let quote: Mint | "usd" = "usd";
  if (query.currency === "token") {
    const other = addressOf(meta?.["quote"]);
    if (other === null || other === base) return null;
    quote = other;
  }
  const list = record(record(body?.["data"])?.["attributes"])?.["ohlcv_list"];
  if (!Array.isArray(list)) return null;
  const interval = INTERVAL_MS[query.timeframe];
  const candles: Candle[] = [];
  for (const row of list) {
    const candle = candleOf(row, interval);
    if (candle === null) return null;
    candles.push(candle);
  }
  candles.sort((a, b) => a.start - b.start);
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i]?.start === candles[i - 1]?.start) return null;
  }
  return { query, base, quote, candles, fetchedAt };
}

export async function fetchCandles(
  call: CgCall,
  query: CandleQuery,
  priority: CgPriority,
): Promise<CgResult<CandleSeries>> {
  const result = await call(ohlcvRequest(query), priority);
  if (!result.ok) return { ok: false, reason: result.reason, retryAt: result.retryAt };
  const series = parseOhlcv(result.json, query, result.fetchedAt);
  if (series === null) return { ok: false, reason: "bad_response", retryAt: null };
  return { ok: true, value: series };
}
