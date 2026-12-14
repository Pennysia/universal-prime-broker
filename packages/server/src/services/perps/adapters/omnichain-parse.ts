/**
 * Strict payload parsers for omnichain perp venues (Hyperliquid, Orderly, Lighter, Aster).
 * Malformed payloads return null (fail closed); unreadable rows are dropped, never synthesized.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import type { PerpsMarket } from "../types";

export const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
export const ORDERLY_BASE_URL = "https://api-evm.orderly.org";
export const LIGHTER_BASE_URL = "https://mainnet.zklighter.elliot.ai";
export const ASTER_BASE_URL = "https://fapi.asterdex.com";

const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const ORDERLY_SYM_RE = /^PERP_([A-Z0-9]+)_USDC$/;

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function normSym(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "");
  return SYMBOL_RE.test(clean) ? clean : null;
}

function posDec(v: unknown): string | null {
  const raw =
    typeof v === "string" ? v.trim() : typeof v === "number" ? plainDecimalFromNumber(v) : null;
  if (raw === null) return null;
  const parsed = parseDecimal(raw, 12, "truncate");
  return parsed.ok && parsed.value > 0n ? toDecimalString(parsed.value, 12) : null;
}

function num(v: unknown): number | null {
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

/** Parses Hyperliquid `POST /info` `{ type: "metaAndAssetCtxs" }` tuple `[meta, assetCtxs]`. */
export function parseHyperliquidMarkets(body: unknown, observedAt: UnixMs): PerpsMarket[] | null {
  if (!Array.isArray(body) || body.length < 2) return null;
  const universe = asObj(body[0])?.["universe"];
  const ctxs = body[1];
  if (!Array.isArray(universe) || !Array.isArray(ctxs)) return null;

  const markets: PerpsMarket[] = [];
  const count = Math.min(universe.length, ctxs.length);
  for (let i = 0; i < count; i += 1) {
    const u = asObj(universe[i]);
    const c = asObj(ctxs[i]);
    if (u === null || c === null || u["isDelisted"] === true) continue;
    const symbol = normSym(u["name"]);
    const maxLev = num(u["maxLeverage"]);
    const markPriceUsd = posDec(c["markPx"]);
    if (symbol === null || maxLev === null || maxLev < 1 || markPriceUsd === null) continue;
    const indexPriceUsd = posDec(c["oraclePx"]) ?? markPriceUsd;
    const funding = num(c["funding"]);
    const oiUnits = posDec(c["openInterest"]);
    markets.push({
      symbol,
      venue: "hyperliquid",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: funding === null ? null : funding * 10_000,
      openInterestUsd: oiUnits === null ? null : mulUsd(oiUnits, markPriceUsd),
      maxLeverage: clampLev(maxLev),
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd: "10",
      takerFeeBps: 4.5,
      maintenanceMarginBps: Math.max(50, Math.round(5_000 / maxLev)),
      observedAt,
      source: { venue: "hyperliquid", endpoint: "hyperliquid /info metaAndAssetCtxs" },
    });
  }
  return markets;
}

/** Parses Orderly `GET /v1/public/futures` joined with optional `GET /v1/public/info`. */
export function parseOrderlyMarkets(
  futuresBody: unknown,
  infoBody: unknown,
  observedAt: UnixMs,
): PerpsMarket[] | null {
  const rows = asObj(asObj(futuresBody)?.["data"])?.["rows"];
  if (!Array.isArray(rows)) return null;

  const infoBySym = new Map<string, Record<string, unknown>>();
  const infoRows = asObj(asObj(infoBody)?.["data"])?.["rows"];
  if (Array.isArray(infoRows)) {
    for (const r of infoRows) {
      const obj = asObj(r);
      const sym = typeof obj?.["symbol"] === "string" ? obj["symbol"] : null;
      if (obj !== null && sym !== null) infoBySym.set(sym, obj);
    }
  }

  const markets: PerpsMarket[] = [];
  for (const r of rows) {
    const row = asObj(r);
    const rawSym = typeof row?.["symbol"] === "string" ? row["symbol"].trim().toUpperCase() : null;
    if (row === null || rawSym === null) continue;
    if (row["status"] !== undefined && row["status"] !== "ACTIVE") continue;
    const match = ORDERLY_SYM_RE.exec(rawSym);
    const symbol = match !== null ? normSym(match[1]) : null;
    const markPriceUsd = posDec(row["mark_price"]);
    if (symbol === null || markPriceUsd === null) continue;
    const indexPriceUsd = posDec(row["index_price"]) ?? markPriceUsd;

    const info = infoBySym.get(rawSym);
    const baseImr = num(info?.["base_imr"]);
    const baseMmr = num(info?.["base_mmr"]);
    const maxLeverage = baseImr !== null && baseImr > 0 ? clampLev(1 / baseImr) : 20;
    const maintenanceMarginBps =
      baseMmr !== null && baseMmr > 0 ? Math.max(25, Math.round(baseMmr * 10_000)) : 250;
    const minNotionalUsd = posDec(info?.["min_notional"]) ?? "10";
    const rawPeriod = num(info?.["funding_period"]);
    const periodHrs = rawPeriod !== null && rawPeriod > 0 ? rawPeriod : 8;
    const rate = num(row["est_funding_rate"]) ?? num(row["last_funding_rate"]);
    const oiUnits = posDec(row["open_interest"]);

    markets.push({
      symbol,
      venue: "orderly",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: rate === null ? null : (rate / periodHrs) * 10_000,
      openInterestUsd: oiUnits === null ? null : mulUsd(oiUnits, markPriceUsd),
      maxLeverage,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd,
      takerFeeBps: 6,
      maintenanceMarginBps,
      observedAt,
      source: { venue: "orderly", endpoint: "orderly /v1/public/futures" },
    });
  }
  return markets;
}

/** Parses Lighter `GET /api/v1/orderBookDetails` joined with optional `/api/v1/funding-rates`. */
export function parseLighterMarkets(
  detailsBody: unknown,
  fundingBody: unknown,
  observedAt: UnixMs,
): PerpsMarket[] | null {
  const details = asObj(detailsBody)?.["order_book_details"];
  if (!Array.isArray(details)) return null;

  const fundingById = new Map<number, number>();
  const fundingBySym = new Map<string, number>();
  const rawRates = asObj(fundingBody)?.["funding_rates"];
  if (Array.isArray(rawRates)) {
    for (const r of rawRates) {
      const f = asObj(r);
      if (f === null || f["exchange"] !== "lighter") continue;
      const rate = num(f["rate"]);
      if (rate === null) continue;
      const mid = num(f["market_id"]);
      if (mid !== null) fundingById.set(mid, rate);
      const sym = normSym(f["symbol"]);
      if (sym !== null) fundingBySym.set(sym, rate);
    }
  }

  const markets: PerpsMarket[] = [];
  for (const r of details) {
    const m = asObj(r);
    if (m === null || m["market_type"] !== "perp" || m["status"] !== "active") continue;
    const cfg = asObj(m["market_config"]);
    if (m["is_frozen"] === true || m["hidden"] === true || cfg?.["hidden"] === true) continue;
    const symbol = normSym(m["symbol"]);
    const markPriceUsd = posDec(m["mark_price"]);
    if (symbol === null || markPriceUsd === null) continue;
    const indexPriceUsd = posDec(m["index_price"]) ?? markPriceUsd;

    const minImf = num(m["min_initial_margin_fraction"]);
    const mmf = num(m["maintenance_margin_fraction"]);
    const maxLeverage = minImf !== null && minImf > 0 ? clampLev(10_000 / minImf) : 20;
    const maintenanceMarginBps = mmf !== null && mmf > 0 ? Math.max(25, Math.round(mmf)) : 250;
    const rawFee = num(m["taker_fee"]);
    const takerFeeBps = rawFee !== null && rawFee >= 0 ? rawFee * 10_000 : null;
    const mid = num(m["market_id"]);
    const funding8h =
      (mid !== null ? fundingById.get(mid) : undefined) ?? fundingBySym.get(symbol) ?? null;

    markets.push({
      symbol,
      venue: "lighter",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: funding8h === null ? null : (funding8h / 8) * 10_000,
      openInterestUsd: posDec(m["open_interest_usd"]),
      maxLeverage,
      minLeverage: 1,
      leverageStep: 0.1,
      minNotionalUsd: posDec(m["min_quote_amount"]) ?? "10",
      takerFeeBps,
      maintenanceMarginBps,
      observedAt,
      source: { venue: "lighter", endpoint: "lighter /api/v1/orderBookDetails" },
    });
  }
  return markets;
}

/** Parses Aster `GET /fapi/v1/premiumIndex` joined with optional `GET /fapi/v1/exchangeInfo`. */
export function parseAsterMarkets(
  premiumBody: unknown,
  exchangeInfoBody: unknown,
  observedAt: UnixMs,
): PerpsMarket[] | null {
  if (!Array.isArray(premiumBody)) return null;

  const infoBySym = new Map<string, Record<string, unknown>>();
  const syms = asObj(exchangeInfoBody)?.["symbols"];
  const hasExchangeInfo = Array.isArray(syms);
  if (hasExchangeInfo) {
    for (const s of syms) {
      const obj = asObj(s);
      if (obj === null) continue;
      if (
        obj["contractType"] !== "PERPETUAL" ||
        obj["status"] !== "TRADING" ||
        obj["quoteAsset"] !== "USDT"
      ) {
        continue;
      }
      const key = typeof obj["symbol"] === "string" ? obj["symbol"].trim().toUpperCase() : null;
      if (key !== null) infoBySym.set(key, obj);
    }
  }

  const markets: PerpsMarket[] = [];
  for (const r of premiumBody) {
    const row = asObj(r);
    const rawSym = typeof row?.["symbol"] === "string" ? row["symbol"].trim().toUpperCase() : null;
    if (row === null || rawSym === null) continue;
    const info = infoBySym.get(rawSym);
    if (hasExchangeInfo && info === undefined) continue;
    if (!hasExchangeInfo && !rawSym.endsWith("USDT")) continue;

    const baseRaw =
      typeof info?.["baseAsset"] === "string" ? info["baseAsset"] : rawSym.slice(0, -4);
    const symbol = normSym(baseRaw);
    const markPriceUsd = posDec(row["markPrice"]);
    if (symbol === null || markPriceUsd === null) continue;
    const indexPriceUsd = posDec(row["indexPrice"]) ?? markPriceUsd;

    const reqPct = num(info?.["requiredMarginPercent"]);
    const maintPct = num(info?.["maintMarginPercent"]);
    const maxLeverage = reqPct !== null && reqPct > 0 ? clampLev(100 / reqPct) : 20;
    const maintenanceMarginBps =
      maintPct !== null && maintPct > 0 ? Math.max(25, Math.round(maintPct * 100)) : 250;

    let minNotionalUsd = "5";
    const filters = info?.["filters"];
    if (Array.isArray(filters)) {
      const nf = filters.find((f) => asObj(f)?.["filterType"] === "MIN_NOTIONAL");
      const notional = posDec(asObj(nf)?.["notional"]);
      if (notional !== null) minNotionalUsd = notional;
    }
    const rate8h = num(row["lastFundingRate"]);

    markets.push({
      symbol,
      venue: "aster",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: rate8h === null ? null : (rate8h / 8) * 10_000,
      openInterestUsd: null,
      maxLeverage,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd,
      takerFeeBps: 3.5,
      maintenanceMarginBps,
      observedAt,
      source: { venue: "aster", endpoint: "aster /fapi/v1/premiumIndex" },
    });
  }
  return markets;
}
