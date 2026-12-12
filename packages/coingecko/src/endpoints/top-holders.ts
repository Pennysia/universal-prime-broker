/**
 * CoinGecko Analyst Pro Solana top token holders loader:
 * - `/onchain/networks/solana/tokens/{mint}/top_holders` (TTL 10m)
 * Memory-only TTL cache (<= 24 h), single-flight per mint; fails closed and never caches errors.
 */
import { isAddress, type Mint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const TOP_HOLDERS_TTL_MS = 10 * 60_000;
export const TOP_HOLDERS_MAX_ENTRIES = 256;

export interface TokenHolder {
  readonly rank: number;
  readonly address: string;
  readonly label: string | null;
  readonly amount: string | null;
  readonly percentage: number | null;
  readonly valueUsd: number | null;
}

export interface TokenTopHolders {
  readonly mint: Mint;
  readonly holders: readonly TokenHolder[];
  readonly top10Pct: number | null;
  readonly top20Pct: number | null;
  readonly observedAt: UnixMs;
}

export type TopHoldersCallArg = CgPriority | AbortSignal | undefined;

export interface TopHoldersLoader {
  load(mint: Mint, arg?: TopHoldersCallArg): Promise<CgResult<TokenTopHolders>>;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

const amountStr = (v: unknown): string | null => {
  if (typeof v === "string") {
    const trimmed = v.trim();
    return /^\d+(\.\d+)?$/.test(trimmed) ? trimmed : null;
  }
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return String(v);
  return null;
};

function parseIsoMs(v: unknown): UnixMs | null {
  const raw = str(v);
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

function sumTopPct(holders: readonly TokenHolder[], limit: number): number | null {
  let sum = 0;
  let seen = 0;
  for (const h of holders.slice(0, limit)) {
    if (h.percentage !== null) {
      sum += h.percentage;
      seen += 1;
    }
  }
  if (seen === 0) return null;
  return Math.round(Math.min(100, sum) * 10_000) / 10_000;
}

function resolvePriority(arg: TopHoldersCallArg): CgPriority {
  return arg === "interactive" || arg === "report" ? arg : "interactive";
}

function isAborted(arg: TopHoldersCallArg): boolean {
  return typeof AbortSignal !== "undefined" && arg instanceof AbortSignal && arg.aborted;
}

export function topHoldersRequest(mint: Mint): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/top_holders`,
    query: {},
    endpoint: "CG solana/token/top_holders",
  };
}

/** Parses CoinGecko `/onchain/networks/solana/tokens/{mint}/top_holders`; null if malformed. */
export function parseTopHolders(
  mint: Mint,
  json: unknown,
  fallbackObservedAt: UnixMs,
): TokenTopHolders | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  const rawHolders = attrs?.["holders"];
  if (!Array.isArray(rawHolders)) return null;

  const holders: TokenHolder[] = [];
  for (let i = 0; i < rawHolders.length; i += 1) {
    const row = rec(rawHolders[i]);
    if (row === null) continue;
    const address = str(row["address"]);
    if (address === null || !isAddress(address)) continue;
    const rawRank = num(row["rank"]);
    const rank = rawRank !== null && Number.isInteger(rawRank) && rawRank > 0 ? rawRank : i + 1;
    holders.push({
      rank,
      address,
      label: str(row["label"]),
      amount: amountStr(row["amount"]),
      percentage: nonNeg(row["percentage"]),
      valueUsd: nonNeg(row["value"]) ?? nonNeg(row["value_usd"]),
    });
  }
  holders.sort((a, b) => a.rank - b.rank);

  const observedAt = parseIsoMs(attrs?.["last_updated_timestamp"]) ?? fallbackObservedAt;
  return {
    mint,
    holders,
    top10Pct: sumTopPct(holders, 10),
    top20Pct: sumTopPct(holders, 20),
    observedAt,
  };
}

export function createTopHoldersLoader(call: CgCall, clock: Clock): TopHoldersLoader {
  const cache = createTtlCache<TokenTopHolders>(clock, TOP_HOLDERS_MAX_ENTRIES);
  const flight = singleFlight<CgResult<TokenTopHolders>>();

  return {
    load(mint, arg) {
      if (!isAddress(mint)) {
        return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
      }
      if (isAborted(arg)) {
        return Promise.resolve({ ok: false, reason: "unreachable", retryAt: null });
      }
      const hit = cache.get(mint);
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      const priority = resolvePriority(arg);
      return flight(mint, async () => {
        const res = await call(topHoldersRequest(mint), priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseTopHolders(mint, res.json, clock.now());
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set(mint, parsed, TOP_HOLDERS_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
