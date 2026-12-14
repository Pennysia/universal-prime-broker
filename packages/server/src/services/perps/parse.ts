/**
 * Strict payload parsers for Pacifica, Phoenix Perps, and Jupiter Perps market snapshots.
 * Malformed payloads return null (fail closed); unreadable rows are dropped, never synthesized.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import type { PerpsMarket } from "./types";

const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function normalizeSymbol(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "");
  return SYMBOL_RE.test(clean) ? clean : null;
}

function positiveDecimal(v: unknown): string | null {
  const raw =
    typeof v === "string" ? v.trim() : typeof v === "number" ? plainDecimalFromNumber(v) : null;
  if (raw === null) return null;
  const parsed = parseDecimal(raw, 12, "truncate");
  return parsed.ok && parsed.value > 0n ? toDecimalString(parsed.value, 12) : null;
}

function finiteNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Exact decimal multiplication for USD open interest = units × markPrice. */
function multiplyUsd(unitsText: string, priceText: string): string | null {
  const u = parseDecimal(unitsText, 8, "truncate");
  const p = parseDecimal(priceText, 8, "truncate");
  if (!u.ok || !p.ok) return null;
  return toDecimalString((u.value * p.value) / 10n ** 10n, 6);
}

/** Parses Pacifica `/info`, `/info/prices`, and `/info/fees` into normalized markets. */
export function parsePacificaMarkets(
  infoBody: unknown,
  pricesBody: unknown,
  feesBody: unknown,
  now: UnixMs,
): PerpsMarket[] | null {
  const infoData = asObj(infoBody)?.["data"];
  const priceData = asObj(pricesBody)?.["data"];
  if (!Array.isArray(infoData) || !Array.isArray(priceData)) return null;

  let baseTakerFeeBps: number | null = null;
  const feesData = asObj(feesBody)?.["data"];
  if (Array.isArray(feesData)) {
    const level0 = feesData.find((f) => asObj(f)?.["level"] === 0);
    const rate = finiteNumber(asObj(level0)?.["taker_fee_rate"]);
    if (rate !== null && rate >= 0) baseTakerFeeBps = rate * 10_000;
  }

  const pricesBySymbol = new Map<string, Record<string, unknown>>();
  for (const row of priceData) {
    const obj = asObj(row);
    const sym = normalizeSymbol(obj?.["symbol"]);
    if (obj !== null && sym !== null) pricesBySymbol.set(sym, obj);
  }

  const markets: PerpsMarket[] = [];
  for (const row of infoData) {
    const m = asObj(row);
    const symbol = normalizeSymbol(m?.["symbol"]);
    const maxLeverage = finiteNumber(m?.["max_leverage"]);
    const minNotionalUsd = positiveDecimal(m?.["min_order_size"]);
    if (symbol === null || maxLeverage === null || maxLeverage < 1 || minNotionalUsd === null) {
      continue;
    }
    const p = pricesBySymbol.get(symbol);
    if (p === undefined) continue;
    const markPriceUsd = positiveDecimal(p["mark"]);
    const indexPriceUsd = positiveDecimal(p["oracle"]);
    if (markPriceUsd === null || indexPriceUsd === null) continue;

    const fundingFrac = finiteNumber(p["funding"]);
    const oiUnits = positiveDecimal(p["open_interest"]);
    const lotSize = positiveDecimal(m?.["lot_size"]);
    const maintBps = Math.max(50, Math.round(10_000 / (maxLeverage * 2)));

    markets.push({
      symbol,
      venue: "pacifica",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: fundingFrac === null ? null : fundingFrac * 10_000,
      openInterestUsd: oiUnits === null ? null : multiplyUsd(oiUnits, markPriceUsd),
      maxLeverage,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd,
      ...(lotSize !== null ? { lotSize } : {}),
      takerFeeBps: baseTakerFeeBps,
      maintenanceMarginBps: maintBps,
      observedAt: now,
      source: { venue: "pacifica", endpoint: "pacifica /info + /info/prices" },
    });
  }
  return markets;
}

/**
 * Parses Phoenix Perps `/v1/view/exchange/markets` joined with `/v1/markets/stats/latest`.
 * Live Phoenix markets carry mark/oracle prices, base OI, and hourly funding % in `stats/latest`
 * while `riskFactors.maintenanceBps` (e.g. 5000 = 50% of initial margin) scales notional margin.
 */
export function parsePhoenixMarkets(
  body: unknown,
  now: UnixMs,
  statsBody?: unknown,
): PerpsMarket[] | null {
  const list = Array.isArray(body) ? body : asObj(body)?.["markets"];
  if (!Array.isArray(list)) return null;

  const statsList = Array.isArray(statsBody) ? statsBody : asObj(statsBody)?.["markets"];
  const statsBySymbol = new Map<string, Record<string, unknown>>();
  if (Array.isArray(statsList)) {
    for (const row of statsList) {
      const obj = asObj(row);
      const sym = normalizeSymbol(obj?.["symbol"]);
      if (obj !== null && sym !== null) statsBySymbol.set(sym, obj);
    }
  }

  const markets: PerpsMarket[] = [];
  for (const row of list) {
    const m = asObj(row);
    const symbol = normalizeSymbol(m?.["symbol"]);
    const status =
      typeof m?.["marketStatus"] === "string" ? m["marketStatus"].toLowerCase() : "active";
    if (symbol === null || (status !== "active" && status !== "open")) continue;

    const latest = statsBySymbol.get(symbol);
    const snap = asObj(m?.["statsSnapshot"]);
    const markPriceUsd = positiveDecimal(
      latest?.["mark_price"] ?? snap?.["markPrice"] ?? m?.["markPrice"],
    );
    const indexPriceUsd = positiveDecimal(
      latest?.["oracle_price"] ??
        snap?.["indexPrice"] ??
        snap?.["oraclePrice"] ??
        m?.["indexPrice"] ??
        latest?.["mark_price"],
    );
    if (markPriceUsd === null || indexPriceUsd === null) continue;

    const tiers = Array.isArray(m?.["leverageTiers"]) ? m["leverageTiers"] : [];
    const leverages = tiers
      .map((t) => finiteNumber(asObj(t)?.["maxLeverage"]))
      .filter((n): n is number => n !== null && n >= 1);
    const maxLeverage =
      leverages.length > 0 ? Math.max(...leverages) : finiteNumber(m?.["maxLeverage"]);
    if (maxLeverage === null || maxLeverage < 1) continue;

    const takerFrac = finiteNumber(m?.["takerFee"]);
    const risk = asObj(m?.["riskFactors"]);
    const rawMaintBps = finiteNumber(risk?.["maintenanceBps"]);
    // Phoenix reports maintenanceBps as % of initial margin (e.g. 5000 = 50% of 10000/maxLev).
    const maintBps =
      rawMaintBps === null
        ? Math.max(50, Math.round(10_000 / (maxLeverage * 2)))
        : rawMaintBps >= 1_000
          ? Math.max(25, Math.round(((10_000 / maxLeverage) * rawMaintBps) / 10_000))
          : rawMaintBps;

    const latestFundingPct = finiteNumber(latest?.["current_funding_rate"]);
    const snapFundingPct = finiteNumber(snap?.["fundingRatePercentage"]);
    const intervalSec = finiteNumber(m?.["fundingIntervalSeconds"]) ?? 3_600;
    const fundingHourlyBps =
      latestFundingPct !== null
        ? Math.round(latestFundingPct * 100 * 10_000) / 10_000
        : snapFundingPct !== null && intervalSec > 0
          ? snapFundingPct * 100 * (3_600 / intervalSec)
          : null;

    const latestOiBase = positiveDecimal(latest?.["open_interest"]);
    const openInterestUsd =
      latestOiBase !== null
        ? multiplyUsd(latestOiBase, markPriceUsd)
        : positiveDecimal(snap?.["openInterestUsd"]);

    markets.push({
      symbol,
      venue: "phoenix",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: fundingHourlyBps,
      openInterestUsd,
      maxLeverage,
      minLeverage: 1,
      leverageStep: 0.1,
      minNotionalUsd: positiveDecimal(m?.["minNotionalUsd"]) ?? "10",
      takerFeeBps: takerFrac !== null && takerFrac >= 0 ? takerFrac * 10_000 : null,
      maintenanceMarginBps: maintBps,
      observedAt: now,
      source: {
        venue: "phoenix",
        endpoint: "phoenix /v1/view/exchange/markets + /v1/markets/stats/latest",
      },
    });
  }
  return markets;
}

/** Parses Jupiter Perps JSON market stats into normalized markets (fallback/test format). */
export function parseJupiterPerpsMarkets(body: unknown, now: UnixMs): PerpsMarket[] | null {
  const list = Array.isArray(body) ? body : asObj(body)?.["markets"];
  if (!Array.isArray(list)) return null;

  const markets: PerpsMarket[] = [];
  for (const row of list) {
    const m = asObj(row);
    const symbol = normalizeSymbol(m?.["symbol"]);
    const markPriceUsd = positiveDecimal(m?.["markPrice"] ?? m?.["price"]);
    const indexPriceUsd = positiveDecimal(m?.["indexPrice"] ?? m?.["markPrice"] ?? m?.["price"]);
    const maxLeverage = finiteNumber(m?.["maxLeverage"]);
    if (
      symbol === null ||
      markPriceUsd === null ||
      indexPriceUsd === null ||
      maxLeverage === null ||
      maxLeverage < 1
    ) {
      continue;
    }
    const feeBps = finiteNumber(m?.["takerFeeBps"]);
    const maintBps = finiteNumber(m?.["maintenanceMarginBps"]) ?? 100;
    const fundingHourlyBps = finiteNumber(
      m?.["fundingRateHourlyBps"] ?? m?.["borrowRateHourlyBps"],
    );

    markets.push({
      symbol,
      venue: "jupiter_perps",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps: fundingHourlyBps,
      openInterestUsd: positiveDecimal(m?.["openInterestUsd"]),
      maxLeverage,
      minLeverage: 1.1,
      leverageStep: 0.01,
      minNotionalUsd: positiveDecimal(m?.["minNotionalUsd"]) ?? "10",
      takerFeeBps: feeBps !== null && feeBps >= 0 ? feeBps : null,
      maintenanceMarginBps: maintBps,
      observedAt: now,
      source: { venue: "jupiter_perps", endpoint: "jupiter /v1/market-stats" },
    });
  }
  return markets;
}
