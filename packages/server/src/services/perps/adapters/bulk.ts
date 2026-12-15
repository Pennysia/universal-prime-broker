/**
 * Bulk.trade (Solana-native validator-embedded perp CLOB) keyless public adapter (`venue: "bulk"`).
 *
 * Provenance (verified live 2026-12-15):
 * - Docs: https://docs.bulk.trade (OpenAPI: https://docs.bulk.trade/api-reference/openapi.yaml)
 * - Base URL: `https://mainnet-api1.bulk.trade/api/v1` (keyless REST)
 * - Markets: `GET /exchangeInfo` (`status: "TRADING"`) joined with `GET /ticker/{symbol}`
 *   (`markPrice`, `oraclePrice`, `openInterest` in base units, `fundingRate` hourly decimal).
 * - L2 Book: `GET /l2book?type=l2book&coin={SYM}-USD` (`levels: [bids, asks]` of `{ px, sz, n }`).
 * - Account: `POST /account` `{ type: "fullAccount", user: "<solanaPubkey>" }` (keyless).
 * - Fee schedule (https://docs.bulk.trade/bulk-exchange/fees.md): Tier 1 (<$1M 14d vol) = 3.5 bps
 *   taker, 0 bps maker.
 *
 * Fail-closed: malformed payloads, non-positive prices, or empty sets return `null` / error.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import type { PerpsMarket, PerpsVenueResult } from "../types";
import type { ParsedL2Book, RawBookLevel } from "./omnichain-book";

export const BULK_BASE_URL = "https://mainnet-api1.bulk.trade/api/v1";

const BULK_TAKER_FEE_BPS = 3.5;
const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const BULK_BOOK_SYMBOL_MAP: Readonly<Record<string, string>> = {
  SP500: "US500",
};

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function normSym(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/-USD$/i, "")
    .replace(/-PERP$/i, "");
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

/** Maps a canonical perp symbol (e.g. `SOL`, `SP500`) to Bulk's market coin (`SOL-USD`, `US500-USD`). */
export function bulkBookSymbol(symbol: string): string {
  const clean = symbol
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "")
    .replace(/-USD$/i, "");
  const mapped = BULK_BOOK_SYMBOL_MAP[clean] ?? clean;
  return `${mapped}-USD`;
}

/** Parses Bulk `GET /exchangeInfo` joined with per-symbol `GET /ticker/{symbol}` snapshots. */
export function parseBulkMarkets(
  exchangeInfoBody: unknown,
  tickersBySymbol: ReadonlyMap<string, unknown>,
  now: UnixMs,
): PerpsMarket[] | null {
  if (!Array.isArray(exchangeInfoBody)) return null;

  const markets: PerpsMarket[] = [];
  for (const item of exchangeInfoBody) {
    const info = asObj(item);
    if (info === null || info["status"] !== "TRADING") continue;
    const rawPair = typeof info["symbol"] === "string" ? info["symbol"].trim() : "";
    const symbol = normSym(info["baseAsset"] ?? rawPair);
    const rawLev = finiteNum(info["maxLeverage"]);
    if (symbol === null || rawPair === "" || rawLev === null || rawLev < 1) continue;

    const ticker = asObj(tickersBySymbol.get(rawPair));
    if (ticker === null) continue;
    const markPriceUsd = posDec(ticker["markPrice"]);
    if (markPriceUsd === null) continue;
    const indexPriceUsd = posDec(ticker["oraclePrice"]) ?? markPriceUsd;

    const funding = finiteNum(ticker["fundingRate"]);
    const fundingRateHourlyBps =
      funding === null ? null : Math.round(funding * 10_000 * 10_000) / 10_000;
    const oiUnits = posDec(ticker["openInterest"]);
    const maxLeverage = clampLev(rawLev);
    const minNotionalUsd = posDec(info["minNotional"], 6) ?? "10";
    const lotSize = posDec(info["sizeIncrement"], 12);

    markets.push({
      symbol,
      venue: "bulk",
      markPriceUsd,
      indexPriceUsd,
      fundingRateHourlyBps:
        fundingRateHourlyBps !== null && Object.is(fundingRateHourlyBps, -0)
          ? 0
          : fundingRateHourlyBps,
      openInterestUsd: oiUnits === null ? null : mulUsd(oiUnits, markPriceUsd),
      maxLeverage,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd,
      ...(lotSize !== null ? { lotSize } : {}),
      takerFeeBps: BULK_TAKER_FEE_BPS,
      maintenanceMarginBps: Math.max(50, Math.round(5_000 / maxLeverage)),
      observedAt: now,
      source: { venue: "bulk", endpoint: "bulk /exchangeInfo + /ticker" },
    });
  }
  return markets.length > 0 ? markets : null;
}

export interface LoadBulkMarketsParams {
  readonly fetchFn: FetchFn;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly baseUrl?: string;
}

/** Fetches and validates live Bulk.trade Solana perpetual markets via injected `fetchFn`. */
export async function loadBulkMarkets(params: LoadBulkMarketsParams): Promise<PerpsVenueResult> {
  const base = (params.baseUrl ?? BULK_BASE_URL).replace(/\/+$/, "");
  const headers = { accept: "application/json" };
  let infoRes: Response;
  try {
    infoRes = await params.fetchFn(`${base}/exchangeInfo`, { headers, signal: params.signal });
  } catch {
    return { ok: false, venue: "bulk", reason: "unreachable" };
  }
  if (infoRes.status === 429) return { ok: false, venue: "bulk", reason: "rate_limited" };
  if (!infoRes.ok) return { ok: false, venue: "bulk", reason: "unreachable" };

  let infoBody: unknown;
  try {
    infoBody = await infoRes.json();
  } catch {
    return { ok: false, venue: "bulk", reason: "bad_response" };
  }
  if (!Array.isArray(infoBody)) return { ok: false, venue: "bulk", reason: "bad_response" };

  const tradingPairs = infoBody
    .map((item) => asObj(item))
    .filter((m): m is Record<string, unknown> => m !== null && m["status"] === "TRADING")
    .map((m) => (typeof m["symbol"] === "string" ? m["symbol"].trim() : ""))
    .filter((s) => s !== "");
  if (tradingPairs.length === 0) return { ok: false, venue: "bulk", reason: "bad_response" };

  const tickersBySymbol = new Map<string, unknown>();
  let rateLimited = false;
  await Promise.all(
    tradingPairs.map(async (pair) => {
      try {
        const res = await params.fetchFn(`${base}/ticker/${encodeURIComponent(pair)}`, {
          headers,
          signal: params.signal,
        });
        if (res.status === 429) {
          rateLimited = true;
          return;
        }
        if (res.ok) tickersBySymbol.set(pair, await res.json());
      } catch {
        // Individual ticker failure drops that market; if all fail we fail closed below.
      }
    }),
  );

  const markets = parseBulkMarkets(infoBody, tickersBySymbol, params.now);
  if (markets === null || markets.length === 0) {
    return { ok: false, venue: "bulk", reason: rateLimited ? "rate_limited" : "bad_response" };
  }
  return { ok: true, venue: "bulk", markets };
}

/** Parses Bulk `GET /l2book?type=l2book&coin=<SYM>-USD` (`levels: [bids, asks]` with `{ px, sz }`). */
export function parseBulkBook(json: unknown): ParsedL2Book | null {
  const levels = asObj(json)?.["levels"];
  if (!Array.isArray(levels) || levels.length < 2) return null;
  const rawBids = levels[0];
  const rawAsks = levels[1];
  if (!Array.isArray(rawBids) || !Array.isArray(rawAsks)) return null;

  const parseSide = (side: unknown[]): RawBookLevel[] => {
    const out: RawBookLevel[] = [];
    for (const row of side) {
      const o = asObj(row);
      const price = finiteNum(o?.["px"]);
      const size = finiteNum(o?.["sz"]);
      if (price !== null && price > 0 && size !== null && size > 0) out.push({ price, size });
    }
    return out;
  };
  const bids = parseSide(rawBids).sort((a, b) => b.price - a.price);
  const asks = parseSide(rawAsks).sort((a, b) => a.price - b.price);
  return bids.length > 0 || asks.length > 0 ? { bids, asks } : null;
}
