/**
 * Backpack Exchange keyless public perpetuals market & L2 orderbook adapter (`venue: "backpack"`).
 *
 * Provenance (verified live 2026-12-15):
 * - Docs: https://docs.backpack.exchange/
 * - Base URL: `https://api.backpack.exchange/api/v1` (keyless REST)
 * - Markets: `GET /markets` (`marketType: "PERP"`, `orderBookState: "Open"`, `visible !== false`)
 *   joined with `GET /markPrices` (`markPrice`, `indexPrice`, `fundingRate`) and optional
 *   `GET /openInterest` (`openInterest` in base units).
 * - L2 Book: `GET /depth?symbol={SYM}_USDC_PERP` (`bids: [[price, size]], asks: [[price, size]]`).
 * - Fee schedule (https://backpack.exchange): Tier 1 (<$500k 30d futures vol) = 5.0 bps taker.
 *
 * Fail-closed: malformed payloads, non-positive prices, or empty sets return `null` / error.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import type { PerpsMarket, PerpsVenueResult } from "../types";
import type { ParsedL2Book, RawBookLevel } from "./omnichain-book";

export const BACKPACK_BASE_URL = "https://api.backpack.exchange/api/v1";

const BACKPACK_TAKER_FEE_BPS = 5;
const BACKPACK_MIN_NOTIONAL_USD = "10";
const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const BACKPACK_K_MAP: Readonly<Record<string, string>> = {
  KBONK: "kBONK_USDC_PERP",
  KPEPE: "kPEPE_USDC_PERP",
  KSHIB: "kSHIB_USDC_PERP",
};

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function normSym(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw
    .trim()
    .replace(/\.US$/i, "")
    .replace(/_USDC_PERP$/i, "")
    .replace(/-PERP$/i, "")
    .toUpperCase();
  return SYMBOL_RE.test(clean) ? clean : null;
}

function posDec(v: unknown, scale = 12): string | null {
  const raw =
    typeof v === "string" ? v.trim() : typeof v === "number" ? plainDecimalFromNumber(v) : null;
  if (raw === null) return null;
  const parsed = parseDecimal(raw, scale, "truncate");
  return parsed.ok && parsed.value > 0n ? toDecimalString(parsed.value, scale) : null;
}

function finiteNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function mulUsd(units: string, price: string): string | null {
  const u = parseDecimal(units, 8, "truncate");
  const p = parseDecimal(price, 8, "truncate");
  if (!u.ok || !p.ok) return null;
  return toDecimalString((u.value * p.value) / 10n ** 10n, 6);
}

const clampLev = (v: number): number => Math.max(1, Math.min(1_000, Math.round(v)));

/** Maps canonical perp symbol (e.g. `SOL`, `kBONK`) to Backpack's depth symbol (`SOL_USDC_PERP`). */
export function backpackBookSymbol(symbol: string): string {
  const clean = symbol
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "");
  const mapped = BACKPACK_K_MAP[clean];
  if (mapped !== undefined) return mapped;
  return clean.endsWith("_USDC_PERP") ? clean : `${clean}_USDC_PERP`;
}

/** Parses Backpack `/markets` + `/markPrices` + optional `/openInterest` into normalized markets. */
export function parseBackpackMarkets(
  marketsBody: unknown,
  markPricesBody: unknown,
  openInterestBody: unknown,
  now: UnixMs,
): PerpsMarket[] | null {
  if (!Array.isArray(marketsBody) || !Array.isArray(markPricesBody)) return null;

  const markByPair = new Map<string, Record<string, unknown>>();
  for (const row of markPricesBody) {
    const obj = asObj(row);
    const pair = typeof obj?.["symbol"] === "string" ? obj["symbol"].trim() : "";
    if (obj !== null && pair !== "") markByPair.set(pair, obj);
  }

  const oiByPair = new Map<string, string>();
  if (Array.isArray(openInterestBody)) {
    for (const row of openInterestBody) {
      const obj = asObj(row);
      const pair = typeof obj?.["symbol"] === "string" ? obj["symbol"].trim() : "";
      const oiUnits = posDec(obj?.["openInterest"]);
      if (pair !== "" && oiUnits !== null) oiByPair.set(pair, oiUnits);
    }
  }

  const markets: PerpsMarket[] = [];
  const seen = new Set<string>();
  for (const row of marketsBody) {
    const m = asObj(row);
    if (
      m === null ||
      m["marketType"] !== "PERP" ||
      m["orderBookState"] !== "Open" ||
      m["visible"] === false
    ) {
      continue;
    }
    const pair = typeof m["symbol"] === "string" ? m["symbol"].trim() : "";
    const symbol = normSym(m["baseSymbol"] ?? pair);
    if (pair === "" || symbol === null || seen.has(symbol)) continue;

    const mp = markByPair.get(pair);
    if (mp === undefined) continue;
    const markPriceUsd = posDec(mp["markPrice"]);
    if (markPriceUsd === null) continue;
    const indexPriceUsd = posDec(mp["indexPrice"]) ?? markPriceUsd;

    const imfBase = finiteNum(asObj(m["imfFunction"])?.["base"]);
    const mmfBase = finiteNum(asObj(m["mmfFunction"])?.["base"]);
    const maxLeverage = imfBase !== null && imfBase > 0 ? clampLev(1 / imfBase) : 20;
    const maintenanceMarginBps =
      mmfBase !== null && mmfBase > 0 ? Math.max(25, Math.round(mmfBase * 10_000)) : 250;

    const rawFunding = finiteNum(mp["fundingRate"]);
    const intervalMs = finiteNum(m["fundingInterval"]) ?? 3_600_000;
    const fundingRateHourlyBps =
      rawFunding !== null && intervalMs > 0
        ? Math.round(rawFunding * (3_600_000 / intervalMs) * 10_000 * 10_000) / 10_000
        : null;

    const oiUnits = oiByPair.get(pair);
    const lotSize = posDec(asObj(asObj(m["filters"])?.["quantity"])?.["stepSize"]);

    seen.add(symbol);
    markets.push({
      symbol,
      venue: "backpack",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps:
        fundingRateHourlyBps !== null && Object.is(fundingRateHourlyBps, -0)
          ? 0
          : fundingRateHourlyBps,
      openInterestUsd: oiUnits === undefined ? null : mulUsd(oiUnits, markPriceUsd),
      maxLeverage,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd: BACKPACK_MIN_NOTIONAL_USD,
      ...(lotSize !== null ? { lotSize } : {}),
      takerFeeBps: BACKPACK_TAKER_FEE_BPS,
      maintenanceMarginBps,
      observedAt: now,
      source: { venue: "backpack", endpoint: "backpack /markets + /markPrices" },
    });
  }
  return markets.length > 0 ? markets : null;
}

export interface LoadBackpackMarketsParams {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly baseUrl?: string;
}

/** Fetches and validates live Backpack Exchange perpetual markets via injected `fetchFn`. */
export async function loadBackpackMarkets(
  params: LoadBackpackMarketsParams,
): Promise<PerpsVenueResult> {
  const base = (params.baseUrl ?? BACKPACK_BASE_URL).replace(/\/+$/, "");
  const init: RequestInit = { headers: { accept: "application/json" }, signal: params.signal };

  let mRes: Response;
  let pRes: Response;
  let oiRes: Response | null = null;
  try {
    [mRes, pRes, oiRes] = await Promise.all([
      params.fetchFn(`${base}/markets`, init),
      params.fetchFn(`${base}/markPrices`, init),
      params.fetchFn(`${base}/openInterest`, init).catch(() => null),
    ]);
  } catch {
    return { ok: false, venue: "backpack", reason: "unreachable" };
  }
  if (mRes.status === 429 || pRes.status === 429) {
    return { ok: false, venue: "backpack", reason: "rate_limited" };
  }
  if (!mRes.ok || !pRes.ok) return { ok: false, venue: "backpack", reason: "unreachable" };

  let marketsBody: unknown;
  let markPricesBody: unknown;
  let openInterestBody: unknown = null;
  try {
    [marketsBody, markPricesBody] = await Promise.all([mRes.json(), pRes.json()]);
    if (oiRes?.ok) openInterestBody = await oiRes.json().catch(() => null);
  } catch {
    return { ok: false, venue: "backpack", reason: "bad_response" };
  }

  const markets = parseBackpackMarkets(marketsBody, markPricesBody, openInterestBody, params.now);
  if (markets === null || markets.length === 0) {
    return { ok: false, venue: "backpack", reason: "bad_response" };
  }
  return { ok: true, venue: "backpack", markets };
}

/** Parses Backpack `GET /depth?symbol=<SYM>_USDC_PERP` (`bids: [[price, size]], asks`). */
export function parseBackpackBook(json: unknown): ParsedL2Book | null {
  const obj = asObj(json);
  const rawBids = obj?.["bids"];
  const rawAsks = obj?.["asks"];
  if (!Array.isArray(rawBids) || !Array.isArray(rawAsks)) return null;

  const parseSide = (side: unknown[]): RawBookLevel[] => {
    const out: RawBookLevel[] = [];
    for (const row of side) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const price = finiteNum(row[0]);
      const size = finiteNum(row[1]);
      if (price !== null && price > 0 && size !== null && size > 0) out.push({ price, size });
    }
    return out;
  };
  const bids = parseSide(rawBids).sort((a, b) => b.price - a.price);
  const asks = parseSide(rawAsks).sort((a, b) => a.price - b.price);
  return bids.length > 0 || asks.length > 0 ? { bids, asks } : null;
}
