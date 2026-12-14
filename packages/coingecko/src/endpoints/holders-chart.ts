/**
 * CoinGecko Analyst Pro Solana historical token holders chart loader:
 * - `/onchain/networks/solana/tokens/{mint}/holders_chart?days=7` (TTL 30m, Analyst+ exclusive)
 * Memory-only TTL cache (<= 24 h), single-flight per mint+days; fails closed, never caches errors.
 */
import { isAddress, type Mint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const HOLDERS_CHART_TTL_MS = 30 * 60_000;
export const HOLDERS_CHART_MAX_ENTRIES = 256;
export type HoldersChartDays = "7" | "30";

export interface HoldersChartPoint {
  readonly ts: number;
  readonly count: number;
}

export interface SolanaHoldersChart {
  readonly mint: Mint;
  readonly days: HoldersChartDays;
  readonly points: readonly HoldersChartPoint[];
  readonly latestCount: number | null;
  readonly earliestCount: number | null;
  readonly changePct: number | null;
  readonly observedAt: UnixMs;
}

export interface HoldersChartLoader {
  load(
    mint: Mint,
    days?: HoldersChartDays,
    priority?: CgPriority,
  ): Promise<CgResult<SolanaHoldersChart>>;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

export function holdersChartRequest(mint: Mint, days: HoldersChartDays = "7"): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/holders_chart`,
    query: { days },
    endpoint: "CG solana/token/holders_chart",
  };
}

/** Parses `/onchain/networks/solana/tokens/{mint}/holders_chart`; returns null if malformed. */
export function parseHoldersChart(
  mint: Mint,
  days: HoldersChartDays,
  json: unknown,
  observedAt: UnixMs,
): SolanaHoldersChart | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  const rawList = attrs?.["token_holders_list"];
  if (!Array.isArray(rawList)) return null;

  const points: HoldersChartPoint[] = [];
  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const ts =
      typeof row[0] === "number"
        ? row[0] > 1e12
          ? row[0]
          : row[0] * 1000
        : typeof row[0] === "string"
          ? Date.parse(row[0])
          : Number.NaN;
    const count = num(row[1]);
    if (!Number.isFinite(ts) || ts <= 0 || count === null || count < 0) continue;
    points.push({ ts: Math.floor(ts), count: Math.floor(count) });
  }
  points.sort((a, b) => a.ts - b.ts);

  const earliest = points[0]?.count ?? null;
  const latest = points.at(-1)?.count ?? null;
  const changePct =
    earliest !== null && latest !== null && earliest > 0
      ? Math.round(((latest - earliest) / earliest) * 1000) / 10
      : null;

  return {
    mint,
    days,
    points,
    latestCount: latest,
    earliestCount: earliest,
    changePct,
    observedAt,
  };
}

export function createHoldersChartLoader(call: CgCall, clock: Clock): HoldersChartLoader {
  const cache = createTtlCache<SolanaHoldersChart>(clock, HOLDERS_CHART_MAX_ENTRIES);
  const flight = singleFlight<CgResult<SolanaHoldersChart>>();

  return {
    load(mint, days = "7", priority = "interactive") {
      if (!isAddress(mint)) {
        return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
      }
      const key = `${mint}:${days}`;
      const hit = cache.get(key);
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      return flight(key, async () => {
        const res = await call(holdersChartRequest(mint, days), priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseHoldersChart(mint, days, res.json, res.fetchedAt);
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set(key, parsed, HOLDERS_CHART_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
