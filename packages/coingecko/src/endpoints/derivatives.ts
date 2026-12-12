/**
 * CoinGecko derivatives market intelligence loaders:
 * - `/derivatives/exchanges?order=open_interest_btc_desc&per_page=15` (TTL 5m)
 * - `/derivatives` (top 40 perpetual contracts by openInterestUsd desc, TTL 5m)
 * Memory-only TTL cache (<= 24 h), single-flight per endpoint; failures are never cached.
 */
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const DERIVATIVES_TTL_MS = 5 * 60_000;
const MAX_EXCHANGES = 15;
const MAX_TICKERS = 40;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";

export interface DerivativeExchange {
  readonly id: string;
  readonly name: string;
  readonly openInterestBtc: number | null;
  readonly tradeVolume24hBtc: number | null;
  readonly perpetualsCount: number | null;
  readonly futuresCount: number | null;
  readonly yearEstablished: number | null;
  readonly image: string | null;
}

export interface DerivativeTicker {
  readonly market: string;
  readonly symbol: string;
  readonly indexId: string | null;
  readonly priceUsd: number | null;
  readonly priceChange24hPct: number | null;
  readonly fundingRatePct: number | null;
  readonly openInterestUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly basisPct: number | null;
  readonly spreadPct: number | null;
}

export type DerivativesCallArg = CgPriority | AbortSignal | undefined;

export interface DerivativesLoader {
  exchanges(arg?: DerivativesCallArg): Promise<CgResult<readonly DerivativeExchange[]>>;
  tickers(arg?: DerivativesCallArg): Promise<CgResult<readonly DerivativeTicker[]>>;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

const cgImage = (v: unknown): string | null => {
  const u = str(v);
  if (u === null) return null;
  return u.startsWith(CG_IMAGE_PREFIX) || u.startsWith(CG_ASSETS_PREFIX) ? u : null;
};

function resolvePriority(arg: DerivativesCallArg): CgPriority {
  return arg === "interactive" || arg === "report" ? arg : "interactive";
}

function isAborted(arg: DerivativesCallArg): boolean {
  return typeof AbortSignal !== "undefined" && arg instanceof AbortSignal && arg.aborted;
}

export const derivativeExchangesRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/derivatives/exchanges",
  query: { order: "open_interest_btc_desc", per_page: String(MAX_EXCHANGES) },
  endpoint: "CG derivatives/exchanges",
});

export const derivativeTickersRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/derivatives",
  query: {},
  endpoint: "CG derivatives",
});

/** Parses `/derivatives/exchanges` response; returns null when malformed. */
export function parseDerivativeExchanges(json: unknown): DerivativeExchange[] | null {
  if (!Array.isArray(json)) return null;
  const out: DerivativeExchange[] = [];
  for (const row of json) {
    if (out.length >= MAX_EXCHANGES) break;
    const item = rec(row);
    const id = str(item?.["id"]);
    const name = str(item?.["name"]);
    if (item === null || id === null || name === null) continue;
    const year = pos(item["year_established"]);
    out.push({
      id,
      name,
      openInterestBtc: nonNeg(item["open_interest_btc"]),
      tradeVolume24hBtc: nonNeg(item["trade_volume_24h_btc"]),
      perpetualsCount: nonNeg(item["number_of_perpetual_pairs"]),
      futuresCount: nonNeg(item["number_of_futures_pairs"]),
      yearEstablished: year !== null && Number.isInteger(year) ? year : null,
      image: cgImage(item["image"]),
    });
  }
  return out;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** Parses `/derivatives`, keeping perpetual contracts sorted by openInterestUsd desc (top 40). */
export function parseDerivativeTickers(json: unknown): DerivativeTicker[] | null {
  if (!Array.isArray(json)) return null;
  const out: DerivativeTicker[] = [];
  for (const row of json) {
    const item = rec(row);
    if (item === null) continue;
    const contractType = str(item["contract_type"])?.toLowerCase();
    if (contractType !== undefined && contractType !== "perpetual") continue;
    const market = str(item["market"]);
    const symbol = str(item["symbol"]);
    if (market === null || symbol === null) continue;
    out.push({
      market,
      symbol,
      indexId: str(item["index_id"]),
      priceUsd: pos(item["price"]),
      priceChange24hPct: num(item["price_percentage_change_24h"]),
      fundingRatePct: num(item["funding_rate"]),
      openInterestUsd: nonNeg(item["open_interest"]),
      volume24hUsd: nonNeg(item["volume_24h"]),
      basisPct: num(item["basis"]),
      spreadPct: nonNeg(item["spread"]),
    });
  }
  out.sort(
    (a, b) =>
      compareNullableDesc(a.openInterestUsd, b.openInterestUsd) ||
      compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
      a.symbol.localeCompare(b.symbol),
  );
  return out.slice(0, MAX_TICKERS);
}

function makeLoader<T>(
  call: CgCall,
  clock: Clock,
  req: () => CgCallRequest,
  parse: (json: unknown) => T | null,
): (arg?: DerivativesCallArg) => Promise<CgResult<T>> {
  const cache = createTtlCache<T>(clock, 2);
  const flight = singleFlight<CgResult<T>>();
  return (arg) => {
    if (isAborted(arg)) return Promise.resolve({ ok: false, reason: "unreachable", retryAt: null });
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    const priority = resolvePriority(arg);
    return flight("singleton", async () => {
      const res = await call(req(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parse(res.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, DERIVATIVES_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createDerivativesLoader(call: CgCall, clock: Clock): DerivativesLoader {
  return {
    exchanges: makeLoader(call, clock, derivativeExchangesRequest, parseDerivativeExchanges),
    tickers: makeLoader(call, clock, derivativeTickersRequest, parseDerivativeTickers),
  };
}
