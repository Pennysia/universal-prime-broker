/**
 * Keyless DefiLlama Fees & Revenue loader for `/api/v1/tokens/:key/fundamentals`:
 * fetches 24h/7d/30d Fees & Revenue plus daily historical chart points from `api.llama.fi`.
 */
import type { SwrCacheFactory } from "../../module";
import { fetchJsonWithTimeout } from "./fundamentals-security";
import type { FinancialsChartPoint, FinancialsData } from "./fundamentals-types";

const LLAMA_BASE = "https://api.llama.fi";
const MAX_CHART_POINTS = 1_100;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

const LLAMA_FEE_SLUGS: Readonly<Record<string, string>> = {
  solana: "solana",
  sol: "solana",
  "jupiter-exchange-solana": "jupiter",
  jup: "jupiter",
  raydium: "raydium",
  ray: "raydium",
  orca: "orca",
  "jito-governance-token": "jito",
  jto: "jito",
  jitosol: "jito",
  kamino: "kamino",
  kmno: "kamino",
  "drift-protocol": "drift",
  drift: "drift",
  meteora: "meteora",
  met: "meteora",
  "pump-fun": "pump",
  pump: "pump",
  marinade: "marinade",
  msol: "marinade",
  "sanctum-2": "sanctum",
  inf: "sanctum",
  "pyth-network": "pyth-network",
  pyth: "pyth-network",
  hyperliquid: "hyperliquid",
  hype: "hyperliquid",
  ethereum: "ethereum",
  eth: "ethereum",
  weth: "ethereum",
  bitcoin: "bitcoin",
  cbbtc: "bitcoin",
  wbtc: "bitcoin",
  "ondo-finance": "ondo-finance",
  ondo: "ondo-finance",
  "lido-dao": "lido",
  aave: "aave",
  uniswap: "uniswap",
  pendle: "pendle",
  "parcl-token": "parcl",
  helium: "helium",
  hnt: "helium",
  render: "render-network",
  starknet: "starknet",
  strk: "starknet",
};

function finiteNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function nonNegNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function cleanStr(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length > 0 ? s : null;
}

function normalizeKey(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseDailyChart(raw: unknown): Map<number, number> {
  const out = new Map<number, number>();
  if (!Array.isArray(raw)) return out;
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const rawTs = finiteNum(row[0]);
    const val = nonNegNum(row[1]);
    if (rawTs === null || val === null) continue;
    const tsMs = rawTs < 10_000_000_000 ? Math.trunc(rawTs) * 1000 : Math.trunc(rawTs);
    out.set(tsMs, val);
  }
  return out;
}

export interface FinancialsLoader {
  loadFinancials(
    keys: readonly (string | null | undefined)[],
    signal?: AbortSignal,
  ): Promise<FinancialsData | null>;
}

export function createFinancialsLoader(
  cache: SwrCacheFactory,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): FinancialsLoader {
  const llamaIndexCache = cache.create<ReadonlyMap<string, string>>("fundamentals.llamaIndex", {
    freshMs: 60 * 60_000,
    staleMs: 6 * 60 * 60_000,
    maxEntries: 1,
  });
  const financialsCache = cache.create<FinancialsData | null>("fundamentals.financials", {
    freshMs: 15 * 60_000,
    staleMs: 60 * 60_000,
    maxEntries: 128,
  });

  async function resolveSlug(
    keys: readonly string[],
    signal?: AbortSignal,
  ): Promise<string | null> {
    for (const key of keys) {
      const alias = LLAMA_FEE_SLUGS[key.trim().toLowerCase()];
      if (alias !== undefined) return alias;
    }
    const index = await llamaIndexCache.get("fees-index", async () => {
      const body = await fetchJsonWithTimeout(
        fetchFn,
        `${LLAMA_BASE}/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`,
        signal,
      );
      const map = new Map<string, string>();
      if (typeof body !== "object" || body === null) return map;
      const protocols = (body as Record<string, unknown>)["protocols"];
      if (!Array.isArray(protocols)) return map;
      for (const item of protocols) {
        if (typeof item !== "object" || item === null) continue;
        const p = item as Record<string, unknown>;
        const slug = cleanStr(p["slug"])?.toLowerCase() ?? null;
        if (slug === null || !SLUG_RE.test(slug)) continue;
        map.set(slug, slug);
        const name = cleanStr(p["name"]);
        if (name !== null) map.set(normalizeKey(name), slug);
        const geckoId = cleanStr(p["gecko_id"])?.toLowerCase() ?? null;
        if (geckoId !== null) map.set(geckoId, slug);
      }
      return map;
    });
    if (index.size === 0) llamaIndexCache.delete("fees-index");
    for (const key of keys) {
      const low = key.trim().toLowerCase();
      const hit = index.get(low) ?? index.get(normalizeKey(low));
      if (hit !== undefined) return hit;
    }
    return null;
  }

  async function loadFinancials(
    keys: readonly (string | null | undefined)[],
    signal?: AbortSignal,
  ): Promise<FinancialsData | null> {
    const cleanKeys = keys.filter((k): k is string => typeof k === "string" && k.trim().length > 0);
    if (cleanKeys.length === 0) return null;
    const slug = await resolveSlug(cleanKeys, signal);
    if (slug === null) return null;

    const data = await financialsCache.get(slug, async () => {
      const [feesRaw, revRaw] = await Promise.all([
        fetchJsonWithTimeout(
          fetchFn,
          `${LLAMA_BASE}/summary/fees/${encodeURIComponent(slug)}`,
          signal,
        ),
        fetchJsonWithTimeout(
          fetchFn,
          `${LLAMA_BASE}/summary/fees/${encodeURIComponent(slug)}?dataType=dailyRevenue`,
          signal,
        ),
      ]);
      const feesObj =
        typeof feesRaw === "object" && feesRaw !== null
          ? (feesRaw as Record<string, unknown>)
          : null;
      const revObj =
        typeof revRaw === "object" && revRaw !== null ? (revRaw as Record<string, unknown>) : null;
      if (feesObj === null && revObj === null) return null;

      const feesSeries = parseDailyChart(feesObj?.["totalDataChart"]);
      const revSeries = parseDailyChart(revObj?.["totalDataChart"]);
      const allTs = Array.from(new Set([...feesSeries.keys(), ...revSeries.keys()])).sort(
        (a, b) => a - b,
      );
      const trimmedTs =
        allTs.length > MAX_CHART_POINTS ? allTs.slice(allTs.length - MAX_CHART_POINTS) : allTs;
      const series: FinancialsChartPoint[] = trimmedTs.map((ts) => ({
        ts,
        feesUsd: feesSeries.get(ts) ?? null,
        revenueUsd: revSeries.get(ts) ?? null,
      }));

      const fees24hUsd = nonNegNum(feesObj?.["total24h"]);
      const revenue24hUsd = nonNegNum(revObj?.["total24h"]);
      if (fees24hUsd === null && revenue24hUsd === null && series.length === 0) return null;

      return {
        protocolName:
          cleanStr(feesObj?.["displayName"] ?? feesObj?.["name"] ?? revObj?.["name"]) ?? slug,
        slug,
        category: cleanStr(feesObj?.["category"] ?? revObj?.["category"]),
        fees24hUsd,
        feesChange1dPct: finiteNum(feesObj?.["change_1d"]),
        fees7dUsd: nonNegNum(feesObj?.["total7d"]),
        fees30dUsd: nonNegNum(feesObj?.["total30d"]),
        revenue24hUsd,
        revenueChange1dPct: finiteNum(revObj?.["change_1d"]),
        revenue7dUsd: nonNegNum(revObj?.["total7d"]),
        revenue30dUsd: nonNegNum(revObj?.["total30d"]),
        series,
        source: "defillama",
      };
    });
    if (data === null) financialsCache.delete(slug);
    return data;
  }

  return { loadFinancials };
}
