/**
 * Pure client-side view helpers for `/screener`:
 * - Token deduplication (1 pool per base token), stable-pair filter, actionable-only filter
 * - Clickable column sorting (nulls always last)
 * - Shareable URL query parsing/serialization (0 API calls)
 * - Relative freshness formatting
 */
import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { SCREENER_PRESETS } from "./screener-presets";
import type {
  PoolFilterState,
  PoolSortDir,
  PoolSortKey,
  ScreenedPoolWire,
  ScreenerMode,
  ScreenerPresetId,
} from "./screener-types";

export type { PoolSortDir, PoolSortKey };

export interface PoolViewOptions {
  readonly uniqueTokens: boolean;
  readonly hideStables: boolean;
  readonly actionableOnly: boolean;
  readonly sortKey: PoolSortKey;
  readonly sortDir: PoolSortDir;
}

export const DEFAULT_VIEW_OPTIONS: PoolViewOptions = {
  uniqueTokens: true,
  hideStables: false,
  actionableOnly: false,
  sortKey: "default",
  sortDir: "desc",
};

const STABLE_SYMBOLS: ReadonlySet<string> = new Set([
  "USDC",
  "USDT",
  "PYUSD",
  "USDS",
  "USD1",
  "USDE",
  "DAI",
  "FDUSD",
  "USDG",
  "USDY",
  "EURC",
  "UXD",
  "SUSDE",
  "SYRUPUSDC",
  "CRVUSD",
]);

/** True when both sides of a `BASE / QUOTE` pool name are known stablecoins. */
export function isStablePair(poolName: string): boolean {
  const parts = poolName.split("/").map((p) => p.trim().toUpperCase());
  if (parts.length < 2) return false;
  const base = parts[0] ?? "";
  const quote = parts[1] ?? "";
  return STABLE_SYMBOLS.has(base) && STABLE_SYMBOLS.has(quote);
}

export interface ScreenedPoolRow {
  readonly pool: ScreenedPoolWire;
  readonly evaluation: ScreenerEvaluation;
  readonly extraPools: number;
}

/** Fail-closed FDV / Reserve multiple: honors explicit backend null; never returns 0/NaN/Infinity. */
export function resolveFdvToReserve(pool: ScreenedPoolWire): number | null {
  if (pool.fdvToReserve !== undefined) {
    return pool.fdvToReserve !== null && Number.isFinite(pool.fdvToReserve) && pool.fdvToReserve > 0
      ? pool.fdvToReserve
      : null;
  }
  if (
    pool.fdvUsd === null ||
    pool.reserveUsd === null ||
    !Number.isFinite(pool.fdvUsd) ||
    !Number.isFinite(pool.reserveUsd) ||
    pool.fdvUsd <= 0 ||
    pool.reserveUsd <= 0
  ) {
    return null;
  }
  const ratio = pool.fdvUsd / pool.reserveUsd;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

function sortMetric(row: ScreenedPoolRow, key: PoolSortKey): number | null {
  switch (key) {
    case "score":
      return row.evaluation.score;
    case "price":
      return row.pool.priceUsd;
    case "change5m":
      return row.pool.change5mPct;
    case "change24h":
      return row.pool.change24hPct;
    case "flow1h":
      return row.pool.volume1hUsd ?? null;
    case "vol24h":
      return row.pool.volume24hUsd;
    case "liq":
      return row.pool.reserveUsd;
    case "fdvToLiq":
      return resolveFdvToReserve(row.pool);
    case "turnover":
      return row.pool.turnoverRatio;
    case "age":
      return row.pool.ageHours;
    case "buyFlow":
      return row.pool.buyPressurePct;
    case "default":
      return null;
  }
}

/** Filters (unique tokens, hide stables, actionable only) and sorts screened pools client-side. */
export function preparePoolRows(
  rows: readonly { readonly pool: ScreenedPoolWire; readonly evaluation: ScreenerEvaluation }[],
  opts: PoolViewOptions,
): readonly ScreenedPoolRow[] {
  const filtered: ScreenedPoolRow[] = [];
  const seenMintIndex = new Map<string, number>();

  for (const item of rows) {
    if (opts.hideStables && isStablePair(item.pool.name)) continue;
    if (opts.actionableOnly && item.evaluation.verdict !== "actionable") continue;

    if (opts.uniqueTokens) {
      const dedupeKey =
        item.pool.baseTokenMint ??
        item.pool.name.split("/")[0]?.trim().toUpperCase() ??
        item.pool.poolAddress;
      const existingIdx = seenMintIndex.get(dedupeKey);
      if (existingIdx !== undefined) {
        const prev = filtered[existingIdx];
        if (prev !== undefined) {
          filtered[existingIdx] = { ...prev, extraPools: prev.extraPools + 1 };
        }
        continue;
      }
      seenMintIndex.set(dedupeKey, filtered.length);
    }

    filtered.push({ pool: item.pool, evaluation: item.evaluation, extraPools: 0 });
  }

  if (opts.sortKey === "default") return filtered;
  const dir = opts.sortDir === "asc" ? 1 : -1;
  return [...filtered].sort((a, b) => {
    const va = sortMetric(a, opts.sortKey);
    const vb = sortMetric(b, opts.sortKey);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va === vb) return 0;
    return va < vb ? -dir : dir;
  });
}

/** Advances column sort state: new key -> desc, desc -> asc, asc -> default. */
export function nextSortState(
  currentKey: PoolSortKey,
  currentDir: PoolSortDir,
  clickedKey: Exclude<PoolSortKey, "default">,
): { readonly sortKey: PoolSortKey; readonly sortDir: PoolSortDir } {
  if (currentKey !== clickedKey) return { sortKey: clickedKey, sortDir: "desc" };
  if (currentDir === "desc") return { sortKey: clickedKey, sortDir: "asc" };
  return { sortKey: "default", sortDir: "desc" };
}

const DEFAULT_PRESET = SCREENER_PRESETS[0] as (typeof SCREENER_PRESETS)[number];
const PRESET_MAP = new Map<string, (typeof SCREENER_PRESETS)[number]>(
  SCREENER_PRESETS.map((p) => [p.id, p]),
);
const ALLOWED_MODES: ReadonlySet<string> = new Set(["pools", "top", "log"]);
const ALLOWED_QUOTES: ReadonlySet<string> = new Set(["sol", "usdc", "usdt"]);
const PAGE_MAP: Readonly<Record<string, number>> = { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 };

/** Parses shareable `/explore?tab=markets&section=pools...` URL query string into mode + filter state. */
export function parseScreenerUrlState(search: string): {
  readonly mode: ScreenerMode;
  readonly filters: PoolFilterState;
} {
  const qs = new URLSearchParams(search);
  const rawMode = (qs.get("view") ?? qs.get("tab") ?? "").trim().toLowerCase();
  const mode: ScreenerMode = ALLOWED_MODES.has(rawMode) ? (rawMode as ScreenerMode) : "pools";

  const rawPreset = qs.get("preset") ?? "";
  const presetMeta = PRESET_MAP.get(rawPreset);
  const base = presetMeta?.defaults ?? DEFAULT_PRESET.defaults;
  const preset: ScreenerPresetId =
    rawPreset === "custom" ? "custom" : (presetMeta?.id ?? base.preset);

  const page = PAGE_MAP[qs.get("page") ?? ""] ?? base.page;
  const rawQuote = (qs.get("quote") ?? "").toLowerCase();
  const quote = ALLOWED_QUOTES.has(rawQuote) ? rawQuote : base.quote;

  const parseBoolParam = (key: string, fallback: boolean): boolean => {
    const v = qs.get(key);
    if (v === "1" || v === "true") return true;
    if (v === "0" || v === "false") return false;
    return fallback;
  };

  return {
    mode,
    filters: {
      preset,
      sort: qs.get("sort") || base.sort,
      dex: qs.get("dex") ?? base.dex,
      quote,
      liqMin: qs.get("liqMin") ?? base.liqMin,
      volMin: qs.get("volMin") ?? base.volMin,
      buys24hMin: qs.get("buys24hMin") ?? base.buys24hMin,
      fdvBand: qs.get("fdv") ?? base.fdvBand,
      ageMaxHours: qs.get("age") ?? base.ageMaxHours,
      goodGtScore: parseBoolParam("gt", base.goodGtScore),
      onCoingecko: parseBoolParam("cg", base.onCoingecko),
      hasSocial: parseBoolParam("social", base.hasSocial),
      page,
    },
  };
}

/** Builds a clean shareable `/explore?tab=markets&section=pools...` path omitting default values. */
export function buildScreenerPageUrl(mode: ScreenerMode, f: PoolFilterState): string {
  const qs = new URLSearchParams();
  qs.set("tab", "markets");
  qs.set("section", "pools");
  if (mode !== "pools") qs.set("view", mode);
  const presetMeta = PRESET_MAP.get(f.preset);
  if (f.preset !== DEFAULT_PRESET.id) qs.set("preset", f.preset);
  const base = presetMeta?.defaults ?? DEFAULT_PRESET.defaults;

  if (f.preset === "custom" || f.sort !== base.sort) qs.set("sort", f.sort);
  if (f.dex) qs.set("dex", f.dex);
  if (f.quote) qs.set("quote", f.quote);
  if (f.preset === "custom" ? f.liqMin : f.liqMin !== base.liqMin) qs.set("liqMin", f.liqMin);
  if (f.preset === "custom" ? f.volMin : f.volMin !== base.volMin) qs.set("volMin", f.volMin);
  if (f.preset === "custom" ? f.buys24hMin : f.buys24hMin !== base.buys24hMin) {
    qs.set("buys24hMin", f.buys24hMin);
  }
  if (f.fdvBand && (f.preset === "custom" || f.fdvBand !== base.fdvBand)) qs.set("fdv", f.fdvBand);
  if (f.ageMaxHours && (f.preset === "custom" || f.ageMaxHours !== base.ageMaxHours)) {
    qs.set("age", f.ageMaxHours);
  }
  if (f.goodGtScore !== base.goodGtScore || (f.preset === "custom" && f.goodGtScore)) {
    qs.set("gt", f.goodGtScore ? "1" : "0");
  }
  if (f.onCoingecko !== base.onCoingecko || (f.preset === "custom" && f.onCoingecko)) {
    qs.set("cg", f.onCoingecko ? "1" : "0");
  }
  if (f.hasSocial !== base.hasSocial || (f.preset === "custom" && f.hasSocial)) {
    qs.set("social", f.hasSocial ? "1" : "0");
  }
  if (f.page > 1) qs.set("page", String(f.page));

  return `/explore?${qs.toString()}`;
}

/** Formats elapsed time since last observed screener update. */
export function formatUpdatedAgo(observedAtMs: number | null, nowMs: number): string {
  if (observedAtMs === null) return "";
  const sec = Math.max(0, Math.floor((nowMs - observedAtMs) / 1000));
  if (sec < 15) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}
