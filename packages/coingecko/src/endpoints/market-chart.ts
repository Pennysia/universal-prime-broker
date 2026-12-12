/**
 * Historical USD price and market-cap series from CoinGecko `/coins/{id}/market_chart`.
 * Strictly in-memory TTL cached (<= 24 h, zero disk persistence) with single-flight dedup;
 * failures are never cached and nothing is synthesized.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export type MarketChartDays = "1" | "7" | "30" | "365" | "max";

export interface MarketChartPoint {
  readonly t: number;
  readonly v: number;
}

export interface MarketChartData {
  readonly id: string;
  readonly days: MarketChartDays;
  readonly prices: readonly MarketChartPoint[];
  readonly marketCaps: readonly MarketChartPoint[];
  readonly totalVolumes: readonly MarketChartPoint[];
  readonly observedAt: UnixMs;
}

export type MarketChartLoader = (
  id: string,
  days: MarketChartDays,
  priority: CgPriority,
) => Promise<CgResult<MarketChartData>>;

/** Strictly <= 24 h per CoinGecko caching rules. */
export const MARKET_CHART_TTL_MS: Readonly<Record<MarketChartDays, number>> = {
  "1": 5 * 60_000,
  "7": 15 * 60_000,
  "30": 30 * 60_000,
  "365": 4 * 60 * 60_000,
  max: 6 * 60 * 60_000,
};

const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export function marketChartRequest(coinId: string, days: MarketChartDays): CgCallRequest {
  const id = encodeURIComponent(coinId);
  return {
    host: "coins",
    path: `/coins/${id}/market_chart`,
    query: {
      vs_currency: "usd",
      days,
    },
    endpoint: "CG coins/market_chart",
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type ZeroPolicy = "refuse" | "drop" | "keep";

function parseSeries(raw: unknown, zeroPolicy: ZeroPolicy): MarketChartPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: MarketChartPoint[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) return null;
    const t = item[0];
    const v = item[1];
    if (typeof t !== "number" || !Number.isSafeInteger(t) || t <= 0) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
    if (v === 0) {
      if (zeroPolicy === "refuse") return null;
      if (zeroPolicy === "drop") continue;
    }
    rows.push({ t, v });
  }
  rows.sort((a, b) => a.t - b.t);
  // Deduplicate equal timestamps keeping the latest observation for that timestamp.
  const deduped: MarketChartPoint[] = [];
  for (const point of rows) {
    const prev = deduped[deduped.length - 1];
    if (prev !== undefined && prev.t === point.t) {
      deduped[deduped.length - 1] = point;
    } else {
      deduped.push(point);
    }
  }
  return deduped;
}

/**
 * Strictly parses a CoinGecko `/coins/{id}/market_chart` response.
 * Returns null if `prices` is missing/malformed/empty; `market_caps` drops zero-supply points,
 * `total_volumes` allows non-negative finite values (including 0), failing closed on malformed rows.
 */
export function parseMarketChart(
  json: unknown,
  id: string,
  days: MarketChartDays,
  observedAt: UnixMs,
): MarketChartData | null {
  const rec = asRecord(json);
  if (rec === null) return null;
  const prices = parseSeries(rec["prices"], "refuse");
  if (prices === null || prices.length === 0) return null;
  const rawCaps = rec["market_caps"];
  const marketCaps = rawCaps === undefined ? [] : parseSeries(rawCaps, "drop");
  if (marketCaps === null) return null;
  const rawVols = rec["total_volumes"];
  const totalVolumes = rawVols === undefined ? [] : parseSeries(rawVols, "keep");
  if (totalVolumes === null) return null;
  return { id, days, prices, marketCaps, totalVolumes, observedAt };
}

/** In-memory TTL cached (<= 24 h), single-flight per (coinId, days). Never caches failures. */
export function createMarketChartLoader(call: CgCall, clock: Clock): MarketChartLoader {
  const cache = createTtlCache<MarketChartData>(clock, 128);
  const flight = singleFlight<CgResult<MarketChartData>>();
  return (id, days, priority) => {
    const cleanId = id.trim().toLowerCase();
    if (!COIN_ID_RE.test(cleanId)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const key = `${cleanId}:${days}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const result = await call(marketChartRequest(cleanId, days), priority);
      if (!result.ok) return { ok: false, reason: result.reason, retryAt: result.retryAt };
      const parsed = parseMarketChart(result.json, cleanId, days, clock.now());
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, MARKET_CHART_TTL_MS[days]);
      return { ok: true, value: parsed };
    });
  };
}
