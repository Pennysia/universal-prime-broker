/**
 * Keyless public market loaders for Bullet, Imperial, and Velocity Solana perp CLOBs.
 * Re-exports pure L2 orderbook parsers and symbol helpers from `./solana-clobs-book`.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import type { PerpsMarket, PerpsVenueResult } from "../types";
import {
  BULLET_BASE_URL,
  bulletBookSymbol,
  IMPERIAL_BASE_URL,
  imperialBookSymbol,
  parseBulletBook,
  parseImperialBook,
  parseVelocityBook,
  toFiniteNum,
  toPosNum,
  VELOCITY_DATA_URL,
  VELOCITY_DLOB_URL,
  velocityBookSymbol,
} from "./solana-clobs-book";

export {
  BULLET_BASE_URL,
  bulletBookSymbol,
  IMPERIAL_BASE_URL,
  imperialBookSymbol,
  parseBulletBook,
  parseImperialBook,
  parseVelocityBook,
  VELOCITY_DATA_URL,
  VELOCITY_DLOB_URL,
  velocityBookSymbol,
};

const BULLET_DEFAULT_TAKER_BPS = 0;
const IMPERIAL_TAKER_BPS = 3.5;
const VELOCITY_DEFAULT_TAKER_BPS = 2.0;
const IMPERIAL_CORE_SYMBOLS = ["SOL", "BTC", "ETH", "HYPE", "WIF"] as const;

const cleanDec = (n: number, maxFrac = 8): string => {
  const fixed = n.toFixed(maxFrac);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
};

const normBase = (raw: string): string => {
  const up = raw
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "")
    .replace(/-USD$/i, "");
  if (up === "KBONK" || up === "1000BONK") return "kBONK";
  if (up === "KPEPE" || up === "1000PEPE") return "kPEPE";
  if (up === "KSHIB" || up === "1000SHIB") return "kSHIB";
  return up;
};

export async function loadBulletMarkets(opts: {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly baseUrl?: string;
}): Promise<PerpsVenueResult> {
  const base = (opts.baseUrl ?? BULLET_BASE_URL).replace(/\/+$/, "");
  const headers = { accept: "application/json" };
  let infoRes: Response;
  let premRes: Response;
  try {
    [infoRes, premRes] = await Promise.all([
      opts.fetchFn(`${base}/fapi/v1/exchangeInfo`, { headers, signal: opts.signal }),
      opts.fetchFn(`${base}/fapi/v1/premiumIndex`, { headers, signal: opts.signal }),
    ]);
  } catch {
    return { ok: false, venue: "bullet", reason: "unreachable" };
  }
  if (infoRes.status === 429 || premRes.status === 429) {
    return { ok: false, venue: "bullet", reason: "rate_limited" };
  }
  if (!infoRes.ok || !premRes.ok) return { ok: false, venue: "bullet", reason: "unreachable" };

  let infoJson: unknown;
  let premJson: unknown;
  try {
    [infoJson, premJson] = await Promise.all([infoRes.json(), premRes.json()]);
  } catch {
    return { ok: false, venue: "bullet", reason: "bad_response" };
  }
  const symbols = (infoJson as { symbols?: unknown })?.symbols;
  if (!Array.isArray(symbols) || !Array.isArray(premJson)) {
    return { ok: false, venue: "bullet", reason: "bad_response" };
  }
  const premBySym = new Map<string, Record<string, unknown>>();
  for (const row of premJson) {
    if (
      typeof row === "object" &&
      row !== null &&
      typeof (row as { symbol?: unknown }).symbol === "string"
    ) {
      premBySym.set((row as { symbol: string }).symbol, row as Record<string, unknown>);
    }
  }
  const markets: PerpsMarket[] = [];
  for (const row of symbols) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (r["status"] !== "TRADING" || typeof r["symbol"] !== "string") continue;
    const prem = premBySym.get(r["symbol"]);
    const mark = toPosNum(prem?.["markPrice"]);
    const index = toPosNum(prem?.["indexPrice"]) ?? mark;
    if (mark === null || index === null) continue;
    // Bullet `/fapi/v1/premiumIndex` quotes `lastFundingRate` on Binance's 8h baseline (0.0001 = 1 bps / 8h),
    // while Bullet settles hourly (0.00125%/hr = 0.125 bps/hr). Normalize to hourly bps.
    const fundingRaw = toFiniteNum(prem?.["lastFundingRate"]);
    const takerArr = Array.isArray(r["takerFeeBps"]) ? r["takerFeeBps"] : [];
    const takerFeeBps = toFiniteNum(takerArr[0]) ?? BULLET_DEFAULT_TAKER_BPS;
    const filters = Array.isArray(r["filters"]) ? (r["filters"] as Record<string, unknown>[]) : [];
    const lot = filters.find((f) => f["filterType"] === "LOT_SIZE");
    const lotSize = typeof lot?.["stepSize"] === "string" ? lot["stepSize"] : null;
    markets.push({
      symbol: normBase(typeof r["baseAsset"] === "string" ? r["baseAsset"] : r["symbol"]),
      venue: "bullet",
      markPriceUsd: cleanDec(mark),
      indexPriceUsd: cleanDec(index),
      fundingRateHourlyBps:
        fundingRaw === null ? null : Math.round(((fundingRaw * 10_000) / 8) * 10_000) / 10_000,
      openInterestUsd: null,
      maxLeverage: 20,
      minNotionalUsd: "5",
      lotSize,
      takerFeeBps,
      maintenanceMarginBps: 250,
      observedAt: opts.now,
      source: { venue: "bullet", endpoint: "bullet /fapi/v1/exchangeInfo + /premiumIndex" },
    });
  }
  return markets.length > 0
    ? { ok: true, venue: "bullet", markets }
    : { ok: false, venue: "bullet", reason: "bad_response" };
}

export async function loadVelocityMarkets(opts: {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly dataBaseUrl?: string;
}): Promise<PerpsVenueResult> {
  const base = (opts.dataBaseUrl ?? VELOCITY_DATA_URL).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await opts.fetchFn(`${base}/stats/markets`, {
      headers: { accept: "application/json" },
      signal: opts.signal,
    });
  } catch {
    return { ok: false, venue: "velocity", reason: "unreachable" };
  }
  if (res.status === 429) return { ok: false, venue: "velocity", reason: "rate_limited" };
  if (!res.ok) return { ok: false, venue: "velocity", reason: "unreachable" };

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, venue: "velocity", reason: "bad_response" };
  }
  const rows = (json as { markets?: unknown })?.markets;
  if (!Array.isArray(rows)) return { ok: false, venue: "velocity", reason: "bad_response" };

  const markets: PerpsMarket[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (r["marketType"] !== "perp" || typeof r["symbol"] !== "string") continue;
    const status = typeof r["status"] === "string" ? r["status"].toLowerCase() : null;
    if (status !== null && status !== "active" && status !== "open" && status !== "trading") {
      continue;
    }
    const mark = toPosNum(r["markPrice"]) ?? toPosNum(r["oraclePrice"]);
    const index = toPosNum(r["oraclePrice"]) ?? mark;
    if (mark === null || index === null) continue;
    const limits = r["limits"] as { leverage?: { max?: unknown } } | undefined;
    const maxLev = Math.max(1, Math.min(100, Math.round(toPosNum(limits?.leverage?.max) ?? 20)));
    const fees = r["fees"] as { taker?: unknown } | undefined;
    const takerDec = toFiniteNum(fees?.taker);
    const takerFeeBps =
      takerDec !== null ? Math.round(takerDec * 10_000 * 100) / 100 : VELOCITY_DEFAULT_TAKER_BPS;
    // Velocity `/stats/markets` reports `fundingRate24h` as % per hour (0.001250 = 0.00125%/hr = 0.125 bps/hr).
    const fHourlyPct = toFiniteNum(r["fundingRate24h"]);
    const fundingRateHourlyBps =
      fHourlyPct === null ? null : Math.round(fHourlyPct * 100 * 10_000) / 10_000;
    const oiObj = r["openInterest"] as { long?: unknown; short?: unknown } | undefined;
    const oiBase = Math.max(
      Math.abs(toFiniteNum(oiObj?.long) ?? 0),
      Math.abs(toFiniteNum(oiObj?.short) ?? 0),
    );
    markets.push({
      symbol: normBase(typeof r["baseAsset"] === "string" ? r["baseAsset"] : r["symbol"]),
      venue: "velocity",
      markPriceUsd: cleanDec(mark),
      indexPriceUsd: cleanDec(index),
      fundingRateHourlyBps,
      openInterestUsd: oiBase > 0 ? cleanDec(oiBase * mark, 2) : null,
      maxLeverage: maxLev,
      minNotionalUsd: "10",
      takerFeeBps,
      maintenanceMarginBps: Math.max(50, Math.round(5_000 / maxLev)),
      observedAt: opts.now,
      source: { venue: "velocity", endpoint: "velocity /stats/markets" },
    });
  }
  return markets.length > 0
    ? { ok: true, venue: "velocity", markets }
    : { ok: false, venue: "velocity", reason: "bad_response" };
}

export async function loadImperialMarkets(opts: {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly baseUrl?: string;
}): Promise<PerpsVenueResult> {
  const base = (opts.baseUrl ?? IMPERIAL_BASE_URL).replace(/\/+$/, "");
  const headers = { accept: "application/json" };
  let rateLimited = false;
  const settled = await Promise.all(
    IMPERIAL_CORE_SYMBOLS.map(async (sym): Promise<PerpsMarket | null> => {
      try {
        const res = await opts.fetchFn(
          `${base}/api/v1/armada/orderbook?asset=${encodeURIComponent(sym)}`,
          { headers, signal: opts.signal },
        );
        if (res.status === 429) {
          rateLimited = true;
          return null;
        }
        if (!res.ok) return null;
        const json = (await res.json()) as Record<string, unknown>;
        if (json["venueReachable"] === false) return null;
        const halt = json["halt"] as Record<string, unknown> | undefined;
        if (halt?.["halted"] === true) return null;
        const stats = json["stats"] as Record<string, unknown> | undefined;
        const mark = toPosNum(stats?.["markPrice"]) ?? toPosNum(json["mid"]);
        const index = toPosNum(stats?.["indexPrice"]) ?? mark;
        if (mark === null || index === null) return null;
        const f1hPct = toFiniteNum(stats?.["fundingRate1hPct"]);
        return {
          symbol: sym,
          venue: "imperial",
          markPriceUsd: cleanDec(mark),
          indexPriceUsd: cleanDec(index),
          fundingRateHourlyBps: f1hPct === null ? null : Math.round(f1hPct * 100 * 100) / 100,
          openInterestUsd: null,
          maxLeverage: 20,
          minNotionalUsd: "10",
          takerFeeBps: IMPERIAL_TAKER_BPS,
          maintenanceMarginBps: 250,
          observedAt: opts.now,
          source: { venue: "imperial", endpoint: "imperial /api/v1/armada/orderbook" },
        };
      } catch {
        return null;
      }
    }),
  );
  const markets = settled.filter((m): m is PerpsMarket => m !== null);
  if (markets.length > 0) return { ok: true, venue: "imperial", markets };
  return { ok: false, venue: "imperial", reason: rateLimited ? "rate_limited" : "unreachable" };
}
