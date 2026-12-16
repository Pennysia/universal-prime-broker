/**
 * CoinGecko Analyst+ derivatives underlyings loader (memory-only cache <= 24 h):
 * - `GET /derivatives/underlyings` (TTL 5 m)
 * Aggregates open interest, 24h volume, average funding rate, and basis per underlying asset.
 * Single-flight dedup; failures are never cached; missing numeric fields stay null.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const DERIVATIVES_UNDERLYINGS_TTL_MS = 5 * 60_000;
const MAX_UNDERLYINGS = 100;

export interface DerivativeUnderlying {
  readonly symbol: string;
  readonly name: string;
  readonly coinId: string | null;
  readonly indexPriceUsd: number | null;
  readonly openInterestUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly avgFundingRatePct: number | null;
  readonly basisPct: number | null;
  readonly contractsCount: number | null;
  readonly lastUpdated: UnixMs | null;
}

export interface DerivativesUnderlyingsData {
  readonly underlyings: readonly DerivativeUnderlying[];
  readonly observedAt: UnixMs;
}

export type DerivativesUnderlyingsLoader = (
  priority?: CgPriority,
) => Promise<CgResult<DerivativesUnderlyingsData>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

export const derivativesUnderlyingsRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/derivatives/underlyings",
  query: {},
  endpoint: "CG derivatives/underlyings",
});

/** Parses `/derivatives/underlyings` array or `{ data: [...] }`; null if malformed. */
export function parseDerivativesUnderlyings(
  json: unknown,
  observedAt: UnixMs,
): DerivativesUnderlyingsData | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;

  const out: DerivativeUnderlying[] = [];
  for (const row of list) {
    const item = rec(row);
    const symbol = str(item?.["symbol"]) ?? str(item?.["index_id"]) ?? str(item?.["id"]);
    if (item === null || symbol === null) continue;
    const countRaw = nonNeg(item["number_of_contracts"]) ?? nonNeg(item["markets_count"]);
    out.push({
      symbol: symbol.toUpperCase(),
      name: str(item["name"]) ?? symbol.toUpperCase(),
      coinId: str(item["coin_id"]) ?? str(item["id"]),
      indexPriceUsd:
        pos(item["index_price_usd"]) ?? pos(item["current_price"]) ?? pos(item["price"]),
      openInterestUsd: nonNeg(item["open_interest_usd"]) ?? nonNeg(item["open_interest"]),
      volume24hUsd:
        nonNeg(item["volume_24h_usd"]) ??
        nonNeg(item["total_volume"]) ??
        nonNeg(item["volume_24h"]),
      avgFundingRatePct: num(item["avg_funding_rate"]) ?? num(item["funding_rate"]),
      basisPct: num(item["basis"]),
      contractsCount: countRaw !== null && Number.isInteger(countRaw) ? countRaw : null,
      lastUpdated: parseIsoMs(item["last_updated"]),
    });
  }
  out.sort(
    (a, b) =>
      compareNullableDesc(a.openInterestUsd, b.openInterestUsd) ||
      compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
      a.symbol.localeCompare(b.symbol),
  );
  return { underlyings: out.slice(0, MAX_UNDERLYINGS), observedAt };
}

export function createDerivativesUnderlyingsLoader(
  call: CgCall,
  clock: Clock,
): DerivativesUnderlyingsLoader {
  const cache = createTtlCache<DerivativesUnderlyingsData>(clock, 2);
  const flight = singleFlight<CgResult<DerivativesUnderlyingsData>>();
  return (priority = "interactive") => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(derivativesUnderlyingsRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseDerivativesUnderlyings(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, DERIVATIVES_UNDERLYINGS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
