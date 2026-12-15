/**
 * Pure presets, query schema, pool signal enrichment, and pre-trade risk intelligence logic
 * for `/api/v1/market/screener` and `/api/v1/tokens/:key/intel`.
 * Every signal is derived strictly from observed CoinGecko data; missing fields stay null.
 */
import type { SolanaPoolSearchItem } from "@upb/coingecko/endpoints/pool-search";
import {
  SCREENER_DEXES,
  SCREENER_SORTS,
  type ScreenedSolanaPool,
  type ScreenerCheck,
  type ScreenerDex,
  type ScreenerSort,
  type SolanaPoolScreenerQuery,
} from "@upb/coingecko/endpoints/pools-screener";
import { type Mint, mint as toMint } from "@upb/core/model/amount";
import type { Schema } from "../../http/types";
import {
  PRESET_QUERIES,
  SCREENER_PRESET_IDS,
  type ScreenerPresetId,
  screenerQueryCacheKey,
} from "./screener-presets";

export { PRESET_QUERIES, SCREENER_PRESET_IDS, type ScreenerPresetId, screenerQueryCacheKey };

const QUOTE_MINTS: Readonly<Record<string, Mint>> = {
  sol: toMint("So11111111111111111111111111111111111111112"),
  usdc: toMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
  usdt: toMint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"),
};

const PRESET_SET: ReadonlySet<string> = new Set(SCREENER_PRESET_IDS);
const SORT_SET: ReadonlySet<string> = new Set(SCREENER_SORTS);
const DEX_SET: ReadonlySet<string> = new Set(SCREENER_DEXES);
const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "preset",
  "sort",
  "dexes",
  "fdvMin",
  "fdvMax",
  "liqMin",
  "liqMax",
  "volMin",
  "ageMaxHours",
  "txMin",
  "buys24hMin",
  "goodGtScore",
  "onCoingecko",
  "hasSocial",
  "quote",
  "page",
]);

export interface ParsedIntelQuery {
  readonly deep: boolean;
}

export const intelQuerySchema: Schema<ParsedIntelQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const r = input as Record<string, unknown>;
    for (const k of Object.keys(r)) {
      if (k !== "deep") return { ok: false, issues: [`unknown query parameter: ${k}`] };
    }
    const raw = r["deep"];
    if (raw === undefined || raw === "" || raw === "0" || raw === "false") {
      return { ok: true, value: { deep: false } };
    }
    if (raw === "1" || raw === "true") {
      return { ok: true, value: { deep: true } };
    }
    return { ok: false, issues: ["deep must be true or false"] };
  },
};

export interface ParsedScreenerRouteQuery {
  readonly preset: ScreenerPresetId;
  readonly query: SolanaPoolScreenerQuery;
}

function parsePosNum(raw: unknown, name: string, max: number): number | undefined | string {
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || !/^\d+(\.\d+)?$/.test(raw.trim())) {
    return `${name} must be a positive number`;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1 || n > max) return `${name} out of range`;
  return n;
}

function parsePage(raw: unknown): number | undefined | string {
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || !/^[1-5]$/.test(raw.trim())) {
    return "page must be an integer between 1 and 5";
  }
  return Number.parseInt(raw.trim(), 10);
}

function parseBool(raw: unknown, name: string): boolean | undefined | string {
  if (raw === undefined || raw === "") return undefined;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return `${name} must be true or false`;
}

export const screenerQuerySchema: Schema<ParsedScreenerRouteQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const r = input as Record<string, unknown>;
    for (const k of Object.keys(r)) {
      if (!ALLOWED_KEYS.has(k)) return { ok: false, issues: [`unknown query parameter: ${k}`] };
    }
    const rawPreset = r["preset"];
    let preset: ScreenerPresetId = "quality_momentum";
    if (rawPreset !== undefined && rawPreset !== "") {
      if (typeof rawPreset !== "string" || !PRESET_SET.has(rawPreset)) {
        return { ok: false, issues: ["invalid screener preset"] };
      }
      preset = rawPreset as ScreenerPresetId;
    }

    const base = PRESET_QUERIES[preset];
    let sort: ScreenerSort | undefined = base.sort;
    if (r["sort"] !== undefined && r["sort"] !== "") {
      if (typeof r["sort"] !== "string" || !SORT_SET.has(r["sort"])) {
        return { ok: false, issues: ["invalid sort parameter"] };
      }
      sort = r["sort"] as ScreenerSort;
    }

    let dexes: ScreenerDex[] | undefined;
    if (r["dexes"] !== undefined && r["dexes"] !== "") {
      if (typeof r["dexes"] !== "string" || r["dexes"].length > 200) {
        return { ok: false, issues: ["invalid dexes parameter"] };
      }
      const parts = r["dexes"]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        if (!DEX_SET.has(p)) return { ok: false, issues: [`unsupported dex: ${p}`] };
      }
      if (parts.length > 0) dexes = parts as ScreenerDex[];
    }

    const fdvMin = parsePosNum(r["fdvMin"], "fdvMin", 1e13);
    const fdvMax = parsePosNum(r["fdvMax"], "fdvMax", 1e13);
    const liqMin = parsePosNum(r["liqMin"], "liqMin", 1e12);
    const liqMax = parsePosNum(r["liqMax"], "liqMax", 1e12);
    const volMin = parsePosNum(r["volMin"], "volMin", 1e12);
    const ageMax = parsePosNum(r["ageMaxHours"], "ageMaxHours", 8_760);
    const txMin = parsePosNum(r["txMin"], "txMin", 10_000_000);
    const buysMin = parsePosNum(r["buys24hMin"], "buys24hMin", 10_000_000);
    const pageRaw = parsePage(r["page"]);
    const goodGt = parseBool(r["goodGtScore"], "goodGtScore");
    const onCg = parseBool(r["onCoingecko"], "onCoingecko");
    const hasSocial = parseBool(r["hasSocial"], "hasSocial");

    let quoteTokenAddresses: Mint[] | undefined;
    if (r["quote"] !== undefined && r["quote"] !== "") {
      if (typeof r["quote"] !== "string") {
        return { ok: false, issues: ["invalid quote parameter"] };
      }
      const qMint = QUOTE_MINTS[r["quote"].trim().toLowerCase()];
      if (qMint === undefined) {
        return { ok: false, issues: ["quote must be one of sol, usdc, usdt"] };
      }
      quoteTokenAddresses = [qMint];
    }

    for (const v of [
      fdvMin,
      fdvMax,
      liqMin,
      liqMax,
      volMin,
      ageMax,
      txMin,
      buysMin,
      pageRaw,
      goodGt,
      onCg,
      hasSocial,
    ]) {
      if (typeof v === "string") return { ok: false, issues: [v] };
    }
    const fdvUsdMin = (fdvMin as number | undefined) ?? base.fdvUsdMin;
    const fdvUsdMax = (fdvMax as number | undefined) ?? base.fdvUsdMax;
    if (fdvUsdMin !== undefined && fdvUsdMax !== undefined && fdvUsdMin > fdvUsdMax) {
      return { ok: false, issues: ["fdvMin cannot exceed fdvMax"] };
    }
    const reserveUsdMin = (liqMin as number | undefined) ?? base.reserveUsdMin;
    const reserveUsdMax = liqMax as number | undefined;
    if (
      reserveUsdMin !== undefined &&
      reserveUsdMax !== undefined &&
      reserveUsdMin > reserveUsdMax
    ) {
      return { ok: false, issues: ["liqMin cannot exceed liqMax"] };
    }

    const checkSet = new Set<ScreenerCheck>(base.checks ?? []);
    if (goodGt === true) checkSet.add("good_gt_score");
    else if (goodGt === false) checkSet.delete("good_gt_score");
    if (onCg === true) checkSet.add("on_coingecko");
    else if (onCg === false) checkSet.delete("on_coingecko");
    if (hasSocial === true) checkSet.add("has_social");
    else if (hasSocial === false) checkSet.delete("has_social");

    const query: SolanaPoolScreenerQuery = {
      ...(sort === undefined ? {} : { sort }),
      ...(dexes === undefined ? {} : { dexes }),
      ...(quoteTokenAddresses === undefined ? {} : { quoteTokenAddresses }),
      ...(fdvUsdMin === undefined ? {} : { fdvUsdMin }),
      ...(fdvUsdMax === undefined ? {} : { fdvUsdMax }),
      ...(reserveUsdMin === undefined ? {} : { reserveUsdMin }),
      ...(reserveUsdMax === undefined ? {} : { reserveUsdMax }),
      ...(((volMin as number | undefined) ?? base.volume24hUsdMin) === undefined
        ? {}
        : { volume24hUsdMin: (volMin as number | undefined) ?? base.volume24hUsdMin }),
      ...(((ageMax as number | undefined) ?? base.poolCreatedHourMax) === undefined
        ? {}
        : { poolCreatedHourMax: (ageMax as number | undefined) ?? base.poolCreatedHourMax }),
      ...(txMin === undefined ? {} : { txCount24hMin: txMin as number }),
      ...(((buysMin as number | undefined) ?? base.buys24hMin) === undefined
        ? {}
        : { buys24hMin: (buysMin as number | undefined) ?? base.buys24hMin }),
      ...(checkSet.size > 0 ? { checks: [...checkSet] } : {}),
      page: pageRaw === undefined ? 1 : (pageRaw as number),
    };
    return { ok: true, value: { preset, query } };
  },
};

/** Adapts a Demo+ `/networks/solana/pools` item into a ScreenedSolanaPool (missing fields = null). */
export function networkPoolToScreenedPool(item: SolanaPoolSearchItem): ScreenedSolanaPool {
  return {
    poolAddress: item.poolAddress,
    name: item.name,
    dex: item.dex,
    priceUsd: item.priceUsd,
    change5mPct: null,
    change1hPct: item.change1hPct,
    change6hPct: null,
    change24hPct: item.change24hPct,
    volume24hUsd: item.volume24hUsd,
    reserveUsd: item.reserveUsd,
    fdvUsd: item.fdvUsd,
    marketCapUsd: item.marketCapUsd,
    buys24h: item.buys24h,
    sells24h: item.sells24h,
    buyers24h: null,
    sellers24h: null,
    poolCreatedAt: item.poolCreatedAt !== null ? new Date(item.poolCreatedAt).toISOString() : null,
    baseTokenMint: item.baseTokenMint,
    quoteTokenMint: item.quoteTokenMint,
  };
}
