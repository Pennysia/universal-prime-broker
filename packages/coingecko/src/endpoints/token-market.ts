/**
 * CoinGecko Analyst+ Solana token-level OHLCV and trades loaders:
 * - `GET [onchain]/networks/solana/tokens/{mint}/ohlcv/{tf}` (TTL 60 s)
 * - `GET [onchain]/networks/solana/tokens/{mint}/trades` (TTL 60 s)
 * Memory-only TTL cache (<= 24 h), single-flight per key; fails closed, never caches errors.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const TOKEN_MARKET_TTL_MS = 60_000;
const MAX_TRADES = 100;

export type TokenOhlcvTimeframe = "day" | "hour" | "minute" | "second";

export interface TokenOhlcvCandle {
  readonly ts: UnixMs;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}

export interface SolanaTokenOhlcv {
  readonly mint: Mint;
  readonly timeframe: TokenOhlcvTimeframe;
  readonly aggregate: number;
  readonly candles: readonly TokenOhlcvCandle[];
  readonly observedAt: UnixMs;
}

export interface SolanaTokenTrade {
  readonly poolAddress: string;
  readonly poolDex: string | null;
  readonly txHash: string;
  readonly txFromAddress: string | null;
  readonly blockNumber: bigint | null;
  readonly blockTimestamp: UnixMs;
  readonly kind: "buy" | "sell";
  readonly fromTokenAddress: Mint | null;
  readonly toTokenAddress: Mint | null;
  readonly fromTokenAmount: string | null;
  readonly toTokenAmount: string | null;
  readonly volumeUsd: number | null;
  readonly anomalous: boolean;
}

export interface SolanaTokenTrades {
  readonly mint: Mint;
  readonly trades: readonly SolanaTokenTrade[];
  readonly observedAt: UnixMs;
}

export type TokenOhlcvLoader = (
  mint: Mint,
  timeframe: TokenOhlcvTimeframe,
  aggregate?: number,
  priority?: CgPriority,
  limit?: number,
) => Promise<CgResult<SolanaTokenOhlcv>>;

export type TokenTradesLoader = (
  mint: Mint,
  priority?: CgPriority,
) => Promise<CgResult<SolanaTokenTrades>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const posNum = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const decimalStr = (v: unknown): string | null => {
  const raw = typeof v === "number" && Number.isFinite(v) ? String(v) : str(v);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? raw : null;
};

const slotOf = (v: unknown): bigint | null => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v > 0) return BigInt(v);
  if (typeof v === "string" && /^[1-9]\d{0,19}$/.test(v)) return BigInt(v);
  return null;
};

const mintOf = (v: unknown): Mint | null => {
  const s = str(v);
  return s !== null && isAddress(s) ? toMint(s) : null;
};

export function tokenOhlcvRequest(
  mint: Mint,
  timeframe: TokenOhlcvTimeframe,
  aggregate = 1,
  limit?: number,
): CgCallRequest {
  if (!Number.isInteger(aggregate) || aggregate < 1 || aggregate > 60) {
    throw new RangeError("tokenOhlcv: aggregate must be 1..60");
  }
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) {
    throw new RangeError("tokenOhlcv: limit must be 1..1000");
  }
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/ohlcv/${timeframe}`,
    query: {
      aggregate: String(aggregate),
      currency: "usd",
      ...(limit !== undefined ? { limit: String(limit) } : {}),
    },
    endpoint: `CG solana/token/ohlcv/${timeframe}`,
  };
}

export function tokenTradesRequest(mint: Mint): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/trades`,
    query: {},
    endpoint: "CG solana/token/trades",
  };
}

/** Parses `[onchain]/networks/solana/tokens/{mint}/ohlcv/{tf}`; null if malformed or wrong base. */
export function parseTokenOhlcv(
  mint: Mint,
  timeframe: TokenOhlcvTimeframe,
  aggregate: number,
  json: unknown,
  observedAt: UnixMs,
): SolanaTokenOhlcv | null {
  const body = rec(json);
  const metaBase = str(rec(rec(body?.["meta"])?.["base"])?.["address"]);
  if (metaBase !== null && metaBase !== mint) return null;
  const list = rec(rec(body?.["data"])?.["attributes"])?.["ohlcv_list"];
  if (!Array.isArray(list)) return null;

  const candles: TokenOhlcvCandle[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) return null;
    const t = row[0];
    if (typeof t !== "number" || !Number.isSafeInteger(t) || t <= 0) return null;
    const open = posNum(row[1]);
    const high = posNum(row[2]);
    const low = posNum(row[3]);
    const close = posNum(row[4]);
    if (open === null || high === null || low === null || close === null) return null;
    if (low > high || close < low || close > high) return null;
    candles.push({
      ts: unixMs(t > 1e12 ? t : t * 1000),
      open,
      high,
      low,
      close,
      volume: nonNeg(row[5]),
    });
  }
  candles.sort((a, b) => a.ts - b.ts);
  const deduped: TokenOhlcvCandle[] = [];
  for (const c of candles) {
    const prev = deduped.at(-1);
    if (prev !== undefined && prev.ts === c.ts) deduped[deduped.length - 1] = c;
    else deduped.push(c);
  }
  return { mint, timeframe, aggregate, candles: deduped, observedAt };
}

/** Parses `[onchain]/networks/solana/tokens/{mint}/trades`; null if structurally invalid. */
export function parseTokenTrades(
  mint: Mint,
  json: unknown,
  observedAt: UnixMs,
): SolanaTokenTrades | null {
  const data = rec(json)?.["data"];
  if (!Array.isArray(data)) return null;

  const trades: SolanaTokenTrade[] = [];
  for (const item of data) {
    if (trades.length >= MAX_TRADES) break;
    const attrs = rec(rec(item)?.["attributes"]);
    if (attrs === null) continue;
    const poolAddress = str(attrs["pool_address"]);
    const txHash = str(attrs["tx_hash"]);
    const rawTime = str(attrs["block_timestamp"]);
    const kind = str(attrs["kind"])?.toLowerCase();
    if (poolAddress === null || !isAddress(poolAddress) || txHash === null || rawTime === null) {
      continue;
    }
    if (kind !== "buy" && kind !== "sell") continue;
    const parsedMs = Date.parse(rawTime);
    if (!Number.isSafeInteger(parsedMs) || parsedMs <= 0) continue;
    trades.push({
      poolAddress,
      poolDex: str(attrs["pool_dex"]),
      txHash,
      txFromAddress: str(attrs["tx_from_address"]),
      blockNumber: slotOf(attrs["block_number"]),
      blockTimestamp: unixMs(parsedMs),
      kind,
      fromTokenAddress: mintOf(attrs["from_token_address"]),
      toTokenAddress: mintOf(attrs["to_token_address"]),
      fromTokenAmount: decimalStr(attrs["from_token_amount"]),
      toTokenAmount: decimalStr(attrs["to_token_amount"]),
      volumeUsd: nonNeg(attrs["volume_in_usd"]),
      anomalous: attrs["is_anomalous"] === true,
    });
  }
  return { mint, trades, observedAt };
}

export function createTokenOhlcvLoader(call: CgCall, clock: Clock): TokenOhlcvLoader {
  const cache = createTtlCache<SolanaTokenOhlcv>(clock, 256);
  const flight = singleFlight<CgResult<SolanaTokenOhlcv>>();
  return (mint, timeframe, aggregate = 1, priority = "interactive", limit) => {
    if (
      !isAddress(mint) ||
      !Number.isInteger(aggregate) ||
      aggregate < 1 ||
      aggregate > 60 ||
      (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000))
    ) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key =
      limit !== undefined
        ? `${mint}:${timeframe}:${aggregate}:${limit}`
        : `${mint}:${timeframe}:${aggregate}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(tokenOhlcvRequest(mint, timeframe, aggregate, limit), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseTokenOhlcv(mint, timeframe, aggregate, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, TOKEN_MARKET_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createTokenTradesLoader(call: CgCall, clock: Clock): TokenTradesLoader {
  const cache = createTtlCache<SolanaTokenTrades>(clock, 256);
  const flight = singleFlight<CgResult<SolanaTokenTrades>>();
  return (mint, priority = "interactive") => {
    if (!isAddress(mint)) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const hit = cache.get(mint);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(mint, async () => {
      const res = await call(tokenTradesRequest(mint), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseTokenTrades(mint, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(mint, parsed, TOKEN_MARKET_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
