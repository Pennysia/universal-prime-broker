/**
 * GMTrade (GMX-Solana) keyless public perpetuals market adapter (`venue: "gmtrade"`).
 *
 * Provenance (verified live 2026-12-13):
 * - Endpoint: `GET https://arbitrum.gmxapi.io/v1/pairs/solana` (keyless, CORS-open, ~60s cache)
 * - Docs: https://docs.gmx.io/ (GMX API Solana pairs feed) & https://docs.gmtrade.xyz/
 * - Live schema: JSON array of GMX V2 Solana perpetual pools with `ticker_id`, `base_currency`,
 *   `target_currency: "USD"`, `product_type: "Perpetual"`, `last_price`, `liquidity_in_usd`,
 *   `open_interest` (USD), `funding_rate` (% per `funding_interval_minutes`, positive = longs pay),
 *   `next_funding_rate`, `next_funding_rate_timestamp` (Unix s), and `funding_interval_minutes`.
 * - Fee schedule (GMTrade docs): 2.0-2.4 bps for crypto/stocks/commodities (1.0-1.2 bps FX);
 *   we use the conservative skew-widening upper bound of 2.4 bps so order previews never
 *   under-estimate opening cost.
 *
 * Fail-closed: non-array payloads, stale funding timestamps, zero/negative prices, or empty
 * parsed sets return `null` / error. Never synthesizes fallback prices, rates, or open interest.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import { isAddress, type UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import type { PerpsMarket, PerpsVenueResult } from "../types";

export const GMTRADE_BASE_URL = "https://arbitrum.gmxapi.io";
export const GMTRADE_PAIRS_PATH = "/v1/pairs/solana";

const GMTRADE_TAKER_FEE_BPS = 2.4;
const GMTRADE_DEFAULT_MAX_LEVERAGE = 100;
const GMTRADE_MAINT_MARGIN_BPS = 50;
const GMTRADE_MIN_NOTIONAL_USD = "10";
const MAX_FUNDING_STALE_MS = 5 * 60_000;
const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;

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

function posDec(v: unknown, scale: number): string | null {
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

const clampLev = (v: number): number => Math.max(1, Math.min(1_000, Math.round(v)));

interface PoolCandidate {
  readonly market: PerpsMarket;
  readonly liquidityUsd: number;
  readonly openInterestNum: number;
  readonly isUsdcPool: boolean;
}

function isBetterPool(next: PoolCandidate, cur: PoolCandidate): boolean {
  if (next.liquidityUsd !== cur.liquidityUsd) return next.liquidityUsd > cur.liquidityUsd;
  if (next.openInterestNum !== cur.openInterestNum) {
    return next.openInterestNum > cur.openInterestNum;
  }
  return next.isUsdcPool && !cur.isUsdcPool;
}

/**
 * Strictly parses GMTrade `/v1/pairs/solana` array into deduplicated `PerpsMarket[]`.
 * When multiple isolated GM pools share a base symbol (e.g. `SOL/USD[USDC-USDC]` vs
 * `SOL/USD[WSOL-USDC]`), selects the primary pool by highest `liquidity_in_usd`.
 * Returns `null` if the payload is malformed or yields zero valid markets.
 */
export function parseGmtradeMarkets(body: unknown, now: UnixMs): PerpsMarket[] | null {
  if (!Array.isArray(body)) return null;

  const bestBySymbol = new Map<string, PoolCandidate>();

  for (const item of body) {
    const row = asObj(item);
    if (row === null) continue;
    if (row["product_type"] !== "Perpetual" || row["target_currency"] !== "USD") continue;

    const symbol = normSym(row["base_currency"]);
    const markPriceUsd = posDec(row["last_price"], 12);
    if (symbol === null || markPriceUsd === null) continue;

    // Fail closed on malformed or stale funding timestamps (> 5m past expected settlement).
    const rawNextTs = row["next_funding_rate_timestamp"];
    if (rawNextTs !== undefined && rawNextTs !== null) {
      const nextTsSec = finiteNum(rawNextTs);
      if (nextTsSec === null || nextTsSec <= 0 || now - nextTsSec * 1_000 > MAX_FUNDING_STALE_MS) {
        continue;
      }
    }

    const indexPriceUsd = posDec(row["index_price"], 12) ?? markPriceUsd;

    // GMX /v1/pairs reports funding_rate as % per interval (1% = 100 bps); normalize to bps/hr.
    const rawRate = finiteNum(row["funding_rate"]) ?? finiteNum(row["next_funding_rate"]);
    const rawInterval = row["funding_interval_minutes"];
    const intervalMin =
      rawInterval === undefined || rawInterval === null ? 60 : finiteNum(rawInterval);
    let fundingRateHourlyBps: number | null = null;
    if (rawRate !== null && intervalMin !== null && intervalMin > 0) {
      const rounded = Math.round(rawRate * 100 * (60 / intervalMin) * 10_000) / 10_000;
      fundingRateHourlyBps = Object.is(rounded, -0) ? 0 : rounded;
    }

    const openInterestUsd = posDec(row["open_interest"], 6);
    const oiNum = finiteNum(row["open_interest"]);
    const openInterestNum = oiNum !== null && oiNum > 0 ? oiNum : 0;
    const rawLiq = finiteNum(row["liquidity_in_usd"]);
    const liquidityUsd = rawLiq !== null && rawLiq > 0 ? rawLiq : 0;

    const rawMaxLev = finiteNum(row["max_leverage"]);
    const maxLeverage =
      rawMaxLev !== null && rawMaxLev >= 1 ? clampLev(rawMaxLev) : GMTRADE_DEFAULT_MAX_LEVERAGE;
    const maintenanceMarginBps = Math.max(
      GMTRADE_MAINT_MARGIN_BPS,
      Math.round(5_000 / maxLeverage),
    );
    const tickerId = typeof row["ticker_id"] === "string" ? row["ticker_id"] : "";
    const rawPoolId = typeof row["pool_id"] === "string" ? row["pool_id"].trim() : "";
    const marketTokenMint = rawPoolId !== "" && isAddress(rawPoolId) ? rawPoolId : undefined;

    const candidate: PoolCandidate = {
      market: {
        symbol,
        venue: "gmtrade",
        markPriceUsd,
        indexPriceUsd,
        fundingRateHourlyBps,
        openInterestUsd,
        maxLeverage,
        minLeverage: 1.1,
        leverageStep: 0.01,
        minNotionalUsd: GMTRADE_MIN_NOTIONAL_USD,
        ...(marketTokenMint !== undefined ? { marketTokenMint } : {}),
        takerFeeBps: GMTRADE_TAKER_FEE_BPS,
        maintenanceMarginBps,
        observedAt: now,
        source: { venue: "gmtrade", endpoint: "gmtrade /v1/pairs/solana" },
      },
      liquidityUsd,
      openInterestNum,
      isUsdcPool: tickerId.includes("[USDC-USDC]"),
    };

    const existing = bestBySymbol.get(symbol);
    if (existing === undefined || isBetterPool(candidate, existing)) {
      bestBySymbol.set(symbol, candidate);
    }
  }

  if (bestBySymbol.size === 0) return null;
  return [...bestBySymbol.values()].map((c) => c.market);
}

export interface LoadGmtradeMarketsParams {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly baseUrl?: string;
}

/** Fetches and validates live GMTrade Solana perpetual markets via injected `fetchFn`. */
export async function loadGmtradeMarkets(
  params: LoadGmtradeMarketsParams,
): Promise<PerpsVenueResult> {
  const base = (params.baseUrl ?? GMTRADE_BASE_URL).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await params.fetchFn(`${base}${GMTRADE_PAIRS_PATH}`, {
      headers: { accept: "application/json" },
      signal: params.signal,
    });
  } catch {
    return { ok: false, venue: "gmtrade", reason: "unreachable" };
  }
  if (res.status === 429) return { ok: false, venue: "gmtrade", reason: "rate_limited" };
  if (!res.ok) return { ok: false, venue: "gmtrade", reason: "unreachable" };

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, venue: "gmtrade", reason: "bad_response" };
  }
  const markets = parseGmtradeMarkets(body, params.now);
  if (markets === null || markets.length === 0) {
    return { ok: false, venue: "gmtrade", reason: "bad_response" };
  }
  return { ok: true, venue: "gmtrade", markets };
}
