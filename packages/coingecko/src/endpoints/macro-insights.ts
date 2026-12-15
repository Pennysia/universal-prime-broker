/**
 * CoinGecko Analyst+ macro & editorial insight loaders (memory-only cache <= 24 h):
 * - `GET /insights` (TTL 15 m)
 * - `GET /global/fear_and_greed_chart` (TTL 1 h)
 * - `GET /global/market_cap_chart` (TTL 1 h)
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const MARKET_INSIGHTS_TTL_MS = 15 * 60_000;
export const GLOBAL_CHART_TTL_MS = 60 * 60_000;
const MAX_INSIGHTS = 25;

export type MacroChartDays = "1" | "7" | "14" | "30" | "90" | "180" | "365" | "max";

export interface MarketInsight {
  readonly title: string;
  readonly description: string;
  readonly relatedCoinIds: readonly string[];
  readonly postedAt: UnixMs | null;
}

export interface MarketInsightsData {
  readonly items: readonly MarketInsight[];
  readonly observedAt: UnixMs;
}

export interface FearGreedPoint {
  readonly ts: UnixMs;
  readonly value: number;
  readonly sentiment: string;
}

export interface GlobalFearGreedChart {
  readonly days: MacroChartDays;
  readonly points: readonly FearGreedPoint[];
  readonly latest: FearGreedPoint | null;
  readonly observedAt: UnixMs;
}

export interface GlobalChartPoint {
  readonly ts: UnixMs;
  readonly value: number;
}

export interface GlobalMarketCapChart {
  readonly days: MacroChartDays;
  readonly marketCaps: readonly GlobalChartPoint[];
  readonly volumes: readonly GlobalChartPoint[];
  readonly observedAt: UnixMs;
}

export type MarketInsightsLoader = (priority?: CgPriority) => Promise<CgResult<MarketInsightsData>>;
export type FearGreedChartLoader = (
  days?: MacroChartDays,
  priority?: CgPriority,
) => Promise<CgResult<GlobalFearGreedChart>>;
export type GlobalMarketCapChartLoader = (
  days?: MacroChartDays,
  priority?: CgPriority,
) => Promise<CgResult<GlobalMarketCapChart>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const parseIsoMs = (v: unknown): UnixMs | null => {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
};

export const marketInsightsRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/insights",
  query: {},
  endpoint: "CG insights",
});

export const fearGreedChartRequest = (days: MacroChartDays = "30"): CgCallRequest => ({
  host: "coins",
  path: "/global/fear_and_greed_chart",
  query: { days },
  endpoint: "CG global/fear_and_greed_chart",
});

export const globalMarketCapChartRequest = (days: MacroChartDays = "30"): CgCallRequest => ({
  host: "coins",
  path: "/global/market_cap_chart",
  query: { days, vs_currency: "usd" },
  endpoint: "CG global/market_cap_chart",
});

export function parseMarketInsights(json: unknown, observedAt: UnixMs): MarketInsightsData | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const items: MarketInsight[] = [];
  for (const entry of list) {
    if (items.length >= MAX_INSIGHTS) break;
    const row = rec(entry);
    const title = str(row?.["title"]);
    const description = str(row?.["description"]);
    if (row === null || title === null || description === null) continue;
    const rawIds = Array.isArray(row["related_coin_ids"]) ? row["related_coin_ids"] : [];
    const relatedCoinIds = rawIds
      .map((x) => str(x))
      .filter((x): x is string => x !== null)
      .slice(0, 12);
    items.push({
      title,
      description,
      relatedCoinIds,
      postedAt: parseIsoMs(row["posted_at"]),
    });
  }
  return { items, observedAt };
}

export function parseFearGreedChart(
  days: MacroChartDays,
  json: unknown,
  observedAt: UnixMs,
): GlobalFearGreedChart | null {
  const raw = rec(json)?.["fear_and_greed"];
  if (!Array.isArray(raw)) return null;
  const points: FearGreedPoint[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 3) return null;
    const t = row[0];
    const v = row[1];
    const s = str(row[2]);
    if (typeof t !== "number" || !Number.isSafeInteger(t) || t <= 0) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) return null;
    if (s === null) return null;
    points.push({ ts: unixMs(t > 1e12 ? t : t * 1000), value: v, sentiment: s });
  }
  points.sort((a, b) => a.ts - b.ts);
  return { days, points, latest: points.at(-1) ?? null, observedAt };
}

function parsePairs(raw: unknown): GlobalChartPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const out: GlobalChartPoint[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) return null;
    const t = row[0];
    const v = row[1];
    if (typeof t !== "number" || !Number.isSafeInteger(t) || t <= 0) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
    out.push({ ts: unixMs(t > 1e12 ? t : t * 1000), value: v });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

export function parseGlobalMarketCapChart(
  days: MacroChartDays,
  json: unknown,
  observedAt: UnixMs,
): GlobalMarketCapChart | null {
  const chart = rec(rec(json)?.["market_cap_chart"]);
  if (chart === null) return null;
  const marketCaps = parsePairs(chart["market_cap"]);
  if (marketCaps === null) return null;
  const rawVol = chart["volume"];
  const volumes = rawVol === undefined ? [] : parsePairs(rawVol);
  if (volumes === null) return null;
  return { days, marketCaps, volumes, observedAt };
}

export function createMarketInsightsLoader(call: CgCall, clock: Clock): MarketInsightsLoader {
  const cache = createTtlCache<MarketInsightsData>(clock, 2);
  const flight = singleFlight<CgResult<MarketInsightsData>>();
  return (priority = "interactive") => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(marketInsightsRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseMarketInsights(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, MARKET_INSIGHTS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createFearGreedChartLoader(call: CgCall, clock: Clock): FearGreedChartLoader {
  const cache = createTtlCache<GlobalFearGreedChart>(clock, 16);
  const flight = singleFlight<CgResult<GlobalFearGreedChart>>();
  return (days = "30", priority = "interactive") => {
    const hit = cache.get(days);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(days, async () => {
      const res = await call(fearGreedChartRequest(days), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseFearGreedChart(days, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(days, parsed, GLOBAL_CHART_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createGlobalMarketCapChartLoader(
  call: CgCall,
  clock: Clock,
): GlobalMarketCapChartLoader {
  const cache = createTtlCache<GlobalMarketCapChart>(clock, 16);
  const flight = singleFlight<CgResult<GlobalMarketCapChart>>();
  return (days = "30", priority = "interactive") => {
    const hit = cache.get(days);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(days, async () => {
      const res = await call(globalMarketCapChartRequest(days), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseGlobalMarketCapChart(days, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(days, parsed, GLOBAL_CHART_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
