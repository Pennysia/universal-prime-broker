/**
 * Jupiter Token API v2 batch market-stats loader (`https://api.jup.ag/tokens/v2/search`):
 * reads real `holderCount`, `liquidity`, and 24h `buyVolume`/`sellVolume` buy-share %
 * for reviewed Solana mints (chunked <= 100 mints, 3.5 s timeout, fails closed to empty map).
 */
import type { FetchFn, Secret, Timers } from "@upb/core/model/runtime";

const JUP_TOKEN_SEARCH_URL = "https://api.jup.ag/tokens/v2/search";
const MAX_MINTS_PER_CHUNK = 100;
const REQUEST_TIMEOUT_MS = 3_500;

export interface JupiterTokenStats {
  readonly holders: number | null;
  readonly liquidityUsd: number | null;
  readonly buySharePct: number | null;
  readonly volumeChange24hPct: number | null;
  readonly createdAt: number | null;
}

export type JupiterStatsLoader = (
  mints: readonly string[],
  signal?: AbortSignal,
) => Promise<ReadonlyMap<string, JupiterTokenStats>>;

export interface JupiterStatsLoaderOptions {
  readonly fetch: FetchFn;
  readonly apiKey?: Secret | null;
  readonly timers?: Timers;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const finiteNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const nonNegNum = (v: unknown): number | null => {
  const n = finiteNum(v);
  return n !== null && n >= 0 ? n : null;
};

const nonNegInt = (v: unknown): number | null => {
  const n = nonNegNum(v);
  return n !== null && Number.isInteger(n) ? n : null;
};

const isoTimestampMs = (v: unknown): number | null => {
  if (typeof v !== "string" || v.trim().length === 0) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
};

/** Parses Jupiter `/tokens/v2/search` array into validated per-mint stats (never synthesizes). */
export function parseJupiterTokenStats(json: unknown): Map<string, JupiterTokenStats> {
  const out = new Map<string, JupiterTokenStats>();
  if (!Array.isArray(json)) return out;
  for (const row of json) {
    const item = rec(row);
    const id = typeof item?.["id"] === "string" ? item["id"].trim() : "";
    if (item === null || id.length === 0) continue;
    const stats24h = rec(item["stats24h"]);
    const buyVol = nonNegNum(stats24h?.["buyVolume"]);
    const sellVol = nonNegNum(stats24h?.["sellVolume"]);
    const totalVol = buyVol !== null && sellVol !== null ? buyVol + sellVol : 0;
    const buySharePct =
      buyVol !== null && sellVol !== null && totalVol > 0
        ? Math.round((buyVol / totalVol) * 1_000) / 10
        : null;
    const firstPool = rec(item["firstPool"]);
    const createdAt = isoTimestampMs(firstPool?.["createdAt"]) ?? isoTimestampMs(item["createdAt"]);
    out.set(id, {
      holders: nonNegInt(item["holderCount"]),
      liquidityUsd: nonNegNum(item["liquidity"]),
      buySharePct,
      volumeChange24hPct: finiteNum(stats24h?.["volumeChange"]),
      createdAt,
    });
  }
  return out;
}

export function createJupiterStatsLoader(options: JupiterStatsLoaderOptions): JupiterStatsLoader {
  return async (mints, outerSignal) => {
    const unique = [...new Set(mints.filter((m) => m.length > 0))];
    if (unique.length === 0) return new Map();
    const merged = new Map<string, JupiterTokenStats>();
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.apiKey !== undefined && options.apiKey !== null) {
      headers["x-api-key"] = options.apiKey.reveal();
    }

    const chunks: string[][] = [];
    for (let i = 0; i < unique.length; i += MAX_MINTS_PER_CHUNK) {
      chunks.push(unique.slice(i, i + MAX_MINTS_PER_CHUNK));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        const controller = new AbortController();
        const onOuterAbort = () => controller.abort();
        if (outerSignal !== undefined) {
          if (outerSignal.aborted) return;
          outerSignal.addEventListener("abort", onOuterAbort, { once: true });
        }
        const timer = options.timers?.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        const fallbackTimer =
          options.timers === undefined
            ? globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
            : null;
        try {
          const url = `${JUP_TOKEN_SEARCH_URL}?query=${encodeURIComponent(chunk.join(","))}`;
          const res = await options.fetch(url, {
            method: "GET",
            headers,
            redirect: "error",
            signal: controller.signal,
          });
          if (!res.ok) return;
          const json: unknown = await res.json();
          for (const [mint, stats] of parseJupiterTokenStats(json)) {
            merged.set(mint, stats);
          }
        } catch {
          // Fail closed per chunk so /api/v1/market never degrades on Jupiter outage.
        } finally {
          if (timer !== undefined) options.timers?.clearTimeout(timer);
          if (fallbackTimer !== null) globalThis.clearTimeout(fallbackTimer);
          outerSignal?.removeEventListener("abort", onOuterAbort);
        }
      }),
    );

    return merged;
  };
}
