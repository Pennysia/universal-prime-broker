/**
 * Market stats and 7-day sparklines from CoinGecko's /coins/markets endpoint.
 * Missing or malformed fields become null, never 0, and nothing is synthesized.
 * Cached in memory for MARKETS_TTL_MS (capped at 24 h by createTtlCache); failures are never cached.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const MARKETS_TTL_MS = 120_000;
const MAX_SPARKLINE_POINTS = 500;

export interface CoinMarketItem {
  id: string;
  logoUrl?: string | null;
  priceUsd: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  sparkline7d: number[] | null;
  observedAt: UnixMs | null;
}

export type MarketsLoader = (
  ids: readonly string[],
  priority: CgPriority,
) => Promise<CgResult<Map<string, CoinMarketItem>>>;

function sortedUnique(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort();
}

export function marketsRequest(ids: readonly string[]): CgCallRequest {
  const sortedIds = sortedUnique(ids);
  return {
    host: "coins",
    path: "/coins/markets",
    query: {
      vs_currency: "usd",
      ids: sortedIds.join(","),
      sparkline: "true",
      price_change_percentage: "1h,24h,7d",
      per_page: String(sortedIds.length),
      page: "1",
    },
    endpoint: "CG coins/markets",
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function parseSparkline(value: unknown): number[] | null {
  const prices = record(value)?.["price"];
  if (!Array.isArray(prices) || prices.length < 2 || prices.length > MAX_SPARKLINE_POINTS) {
    return null;
  }
  const out: number[] = [];
  for (const point of prices) {
    if (typeof point !== "number" || !Number.isFinite(point) || point <= 0) return null;
    out.push(point);
  }
  return out;
}

function parseIsoMs(value: unknown): UnixMs | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

/** Null when the body is not a JSON array; items without a valid string id are skipped. */
export function parseMarkets(json: unknown): Map<string, CoinMarketItem> | null {
  if (!Array.isArray(json)) return null;
  const out = new Map<string, CoinMarketItem>();
  for (const entry of json) {
    const rec = record(entry);
    const id = rec?.["id"];
    if (rec === null || typeof id !== "string" || id.length === 0) continue;
    const change24hPct =
      finiteNumber(rec["price_change_percentage_24h_in_currency"]) ??
      finiteNumber(rec["price_change_percentage_24h"]);
    const rawImg = rec["image"];
    const logoUrl =
      typeof rawImg === "string" && rawImg.startsWith("https://coin-images.coingecko.com/")
        ? rawImg
        : undefined;
    out.set(id, {
      id,
      ...(logoUrl !== undefined ? { logoUrl } : {}),
      priceUsd: positiveFinite(rec["current_price"]),
      change1hPct: finiteNumber(rec["price_change_percentage_1h_in_currency"]),
      change24hPct,
      change7dPct: finiteNumber(rec["price_change_percentage_7d_in_currency"]),
      marketCapUsd: nonNegativeFinite(rec["market_cap"]),
      volume24hUsd: nonNegativeFinite(rec["total_volume"]),
      high24hUsd: positiveFinite(rec["high_24h"]),
      low24hUsd: positiveFinite(rec["low_24h"]),
      sparkline7d: parseSparkline(rec["sparkline_in_7d"]),
      observedAt: parseIsoMs(rec["last_updated"]),
    });
  }
  return out;
}

/** Cached in memory for MARKETS_TTL_MS (≤ 24 h), single-flight per sorted id list. */
export function createMarketsLoader(call: CgCall, clock: Clock): MarketsLoader {
  const cache = createTtlCache<Map<string, CoinMarketItem>>(clock, 64);
  const flight = singleFlight<CgResult<Map<string, CoinMarketItem>>>();
  return (ids, priority) => {
    const sortedIds = sortedUnique(ids);
    if (sortedIds.length === 0) return Promise.resolve({ ok: true, value: new Map() });
    const key = sortedIds.join(",");
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: new Map(hit) });
    return flight(key, async () => {
      const result = await call(marketsRequest(sortedIds), priority);
      if (!result.ok) return { ok: false, reason: result.reason, retryAt: result.retryAt };
      const parsed = parseMarkets(result.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, MARKETS_TTL_MS);
      return { ok: true, value: new Map(parsed) };
    });
  };
}
