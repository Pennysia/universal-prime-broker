/**
 * CoinGecko Analyst+ Solana pool liquidity events loader:
 * - `GET [onchain]/networks/solana/pools/{pool}/liquidity_events` (TTL 2 m)
 * Memory-only TTL cache (<= 24 h), single-flight per pool; fails closed, never caches errors.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const LIQUIDITY_EVENTS_TTL_MS = 2 * 60_000;
const MAX_EVENTS = 100;

export type LiquidityEventKind = "add" | "remove";

export interface SolanaLiquidityEvent {
  readonly id: string;
  readonly kind: LiquidityEventKind;
  readonly blockNumber: bigint | null;
  readonly blockTimestamp: UnixMs | null;
  readonly txHash: string | null;
  readonly txFromAddress: string | null;
  readonly baseTokenAddress: Mint | null;
  readonly quoteTokenAddress: Mint | null;
  readonly baseTokenAmount: string | null;
  readonly quoteTokenAmount: string | null;
  readonly baseTokenPriceUsd: number | null;
  readonly quoteTokenPriceUsd: number | null;
  readonly volumeUsd: number | null;
}

export interface SolanaPoolLiquidityEvents {
  readonly pool: string;
  readonly events: readonly SolanaLiquidityEvent[];
  readonly observedAt: UnixMs;
}

export type PoolLiquidityEventsLoader = (
  pool: string,
  priority?: CgPriority,
) => Promise<CgResult<SolanaPoolLiquidityEvents>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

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

const isoMs = (v: unknown): UnixMs | null => {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
};

export function liquidityEventsRequest(pool: string): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/pools/${pool}/liquidity_events`,
    query: {},
    endpoint: "CG solana/pool/liquidity_events",
  };
}

/** Parses `[onchain]/networks/solana/pools/{pool}/liquidity_events`; null if malformed. */
export function parseLiquidityEvents(
  pool: string,
  json: unknown,
  observedAt: UnixMs,
): SolanaPoolLiquidityEvents | null {
  const data = rec(json)?.["data"];
  if (!Array.isArray(data)) return null;

  const events: SolanaLiquidityEvent[] = [];
  for (const item of data) {
    if (events.length >= MAX_EVENTS) break;
    const obj = rec(item);
    const attrs = rec(obj?.["attributes"]);
    if (obj === null || attrs === null) continue;
    const rawKind = str(attrs["kind"])?.toLowerCase();
    if (rawKind !== "add" && rawKind !== "remove") continue;
    const id = str(obj["id"]) ?? str(attrs["tx_hash"]);
    if (id === null) continue;
    events.push({
      id,
      kind: rawKind,
      blockNumber: slotOf(attrs["block_number"]),
      blockTimestamp: isoMs(attrs["block_timestamp"]),
      txHash: str(attrs["tx_hash"]),
      txFromAddress: str(attrs["tx_from_address"]),
      baseTokenAddress: mintOf(attrs["base_token_address"]),
      quoteTokenAddress: mintOf(attrs["quote_token_address"]),
      baseTokenAmount: decimalStr(attrs["base_token_amount"]),
      quoteTokenAmount: decimalStr(attrs["quote_token_amount"]),
      baseTokenPriceUsd: nonNeg(attrs["base_token_price_in_usd"]),
      quoteTokenPriceUsd: nonNeg(attrs["quote_token_price_in_usd"]),
      volumeUsd: nonNeg(attrs["volume_in_usd"]),
    });
  }
  return { pool, events, observedAt };
}

export function createLiquidityEventsLoader(call: CgCall, clock: Clock): PoolLiquidityEventsLoader {
  const cache = createTtlCache<SolanaPoolLiquidityEvents>(clock, 256);
  const flight = singleFlight<CgResult<SolanaPoolLiquidityEvents>>();
  return (pool, priority = "interactive") => {
    if (!isAddress(pool)) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const hit = cache.get(pool);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(pool, async () => {
      const res = await call(liquidityEventsRequest(pool), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseLiquidityEvents(pool, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(pool, parsed, LIQUIDITY_EVENTS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
