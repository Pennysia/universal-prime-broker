/**
 * Client-side pure CEX-vs-Onchain funding edge (bps/24h) and basis spread (bps) matcher & math,
 * plus memory-only (<= 60s, never persisted to disk/localStorage) `/api/v1/market/derivatives` cache.
 * Uses exact `bigint` arithmetic via `@upb/core/bps` & `@upb/core/decimal` and fails closed on
 * unmatched symbols or stale (> MAX_AGE_MS.shopGate) observations.
 */
import { CENTI_BPS_ONE, ceilDiv, floorDiv } from "@upb/core/bps";
import {
  parseDecimal,
  plainDecimalFromNumber,
  priceE18FromDecimal,
  priceE18FromNumber,
} from "@upb/core/decimal";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { MAX_FUTURE_SKEW_MS } from "@upb/core/observed";
import type { DerivativesTickerRow, PerpsCexEdge, PerpsMarket } from "./types";

const RATE_SCALE = 8;
const RATE_TO_CENTI_BPS = 1_000_000n;
const CEX_8H_PCT_TO_24H_BPS = 300n;
const ONCHAIN_1H_TO_24H = 24n;

const CANONICAL_ALIASES: Readonly<Record<string, string>> = {
  XBT: "BTC",
  WBTC: "BTC",
  CBBTC: "BTC",
  WETH: "ETH",
  WSOL: "SOL",
  RNDR: "RENDER",
  MATIC: "POL",
  PAXG: "XAU",
};

const K_SCALED_BASES: ReadonlySet<string> = new Set([
  "BONK",
  "PEPE",
  "SHIB",
  "FLOKI",
  "LUNC",
  "SATS",
  "RATS",
  "CAT",
  "NEIRO",
  "XEC",
  "WHY",
  "DOGS",
  "PENGU",
]);

const MAJOR_CEX: readonly {
  readonly pattern: RegExp;
  readonly label: string;
  readonly rank: number;
}[] = [
  { pattern: /^binance\b/i, label: "Binance", rank: 1 },
  { pattern: /^bybit\b/i, label: "Bybit", rank: 2 },
  { pattern: /^okx\b/i, label: "OKX", rank: 3 },
  { pattern: /^bitget\b/i, label: "Bitget", rank: 4 },
  { pattern: /^coinbase\b/i, label: "Coinbase", rank: 5 },
  { pattern: /^kraken\b/i, label: "Kraken", rank: 6 },
  { pattern: /^deribit\b/i, label: "Deribit", rank: 7 },
  { pattern: /^gate(?:\.io)?\b/i, label: "Gate", rank: 8 },
  { pattern: /^kucoin\b/i, label: "KuCoin", rank: 9 },
  { pattern: /^htx\b/i, label: "HTX", rank: 10 },
];

const USD_PERP_RE =
  /^(1000|1M)?([A-Z0-9]{2,12})(?:[-_/]?(USDT|USDC|USD))(?:[-_/]?(?:PERP|SWAP|PERPETUAL|UMCBL))?$/;
const PERP_ONLY_RE = /^(1000|1M)?([A-Z0-9]{2,12})[-_/]PERP$/;
const CLEAN_ASSET_RE = /^[A-Z0-9]{1,16}$/;

export interface CanonicalAsset {
  readonly canonical: string;
  readonly multiplier: bigint;
}

export interface MatchedCexTicker {
  readonly exchangeLabel: string;
  readonly rank: number;
  readonly multiplier: bigint;
  readonly canonicalSymbol: string;
  readonly ticker: DerivativesTickerRow;
  readonly observedAt: number;
}

function roundNearestDiv(n: bigint, d: bigint): bigint {
  return n >= 0n ? floorDiv(n * 2n + d, d * 2n) : ceilDiv(n * 2n - d, d * 2n);
}

function parseSignedScaled(value: number, scale: number): bigint | null {
  if (!Number.isFinite(value)) return null;
  const neg = value < 0;
  const plain = plainDecimalFromNumber(Math.abs(value));
  if (plain === null) return null;
  const parsed = parseDecimal(plain, scale, "truncate");
  return parsed.ok ? (neg ? -parsed.value : parsed.value) : null;
}

function centiBpsBigintToBps(centiBps: bigint): number {
  const neg = centiBps < 0n;
  const digits = (neg ? -centiBps : centiBps).toString();
  let acc = 0;
  for (let i = 0; i < digits.length; i += 1) {
    acc = acc * 10 + (digits.charCodeAt(i) - 48);
  }
  const value = (neg ? -acc : acc) / 100;
  return Object.is(value, -0) ? 0 : value;
}

function scaledToBps(scaled: bigint): number {
  return centiBpsBigintToBps(roundNearestDiv(scaled, RATE_TO_CENTI_BPS));
}

export function normalizeCanonicalAsset(raw: string | null | undefined): CanonicalAsset | null {
  if (raw === null || raw === undefined) return null;
  const upper = raw.trim().toUpperCase();
  if (!CLEAN_ASSET_RE.test(upper)) return null;
  let multiplier = 1n;
  let base = upper;
  if (base.startsWith("1000") && base.length > 5) {
    multiplier = 1_000n;
    base = base.slice(4);
  } else if (base.startsWith("1M") && base.length > 3 && K_SCALED_BASES.has(base.slice(2))) {
    multiplier = 1_000_000n;
    base = base.slice(2);
  } else if (base.startsWith("K") && K_SCALED_BASES.has(base.slice(1))) {
    multiplier = 1_000n;
    base = base.slice(1);
  }
  const canonical = CANONICAL_ALIASES[base] ?? base;
  return CLEAN_ASSET_RE.test(canonical) ? { canonical, multiplier } : null;
}

export function isFreshCexTimestamp(observedAt: number | null | undefined, nowMs: number): boolean {
  if (observedAt === null || observedAt === undefined || !Number.isFinite(observedAt)) return false;
  const age = nowMs - observedAt;
  return age <= MAX_AGE_MS.shopGate && age >= -MAX_FUTURE_SKEW_MS;
}

export function matchCexTickerAsset(ticker: DerivativesTickerRow): {
  readonly exchangeLabel: string;
  readonly rank: number;
  readonly asset: CanonicalAsset;
} | null {
  const trimmedMarket = ticker.market.trim();
  const ex = MAJOR_CEX.find((spec) => spec.pattern.test(trimmedMarket));
  if (ex === undefined) return null;

  const sym = ticker.symbol.trim().toUpperCase();
  const usdMatch = USD_PERP_RE.exec(sym);
  const perpMatch = usdMatch === null ? PERP_ONLY_RE.exec(sym) : null;
  const m = usdMatch ?? perpMatch;
  if (m === null) return null;

  const symAsset = normalizeCanonicalAsset(`${m[1] ?? ""}${m[2] ?? ""}`);
  if (symAsset === null) return null;
  if (ticker.indexId !== null) {
    const idxAsset = normalizeCanonicalAsset(ticker.indexId);
    if (idxAsset === null || idxAsset.canonical !== symAsset.canonical) return null;
  } else if (perpMatch !== null) {
    return null;
  }
  return { exchangeLabel: ex.label, rank: ex.rank, asset: symAsset };
}

function preferCandidate(next: MatchedCexTicker, cur: MatchedCexTicker): boolean {
  const nf = next.ticker.fundingRatePct !== null;
  const cf = cur.ticker.fundingRatePct !== null;
  if (nf !== cf) return nf;
  if (next.rank <= 3 !== cur.rank <= 3) return next.rank <= 3;
  const noi = next.ticker.openInterestUsd ?? -1;
  const coi = cur.ticker.openInterestUsd ?? -1;
  if (noi !== coi) return noi > coi;
  if (next.rank !== cur.rank) return next.rank < cur.rank;
  return (next.ticker.volume24hUsd ?? -1) > (cur.ticker.volume24hUsd ?? -1);
}

/** Builds a strict canonical CEX benchmark lookup across all 40 tickers (fails closed if stale). */
export function indexCexBenchmarks(
  tickers: readonly DerivativesTickerRow[],
  observedAt: number | null,
  nowMs: number,
): ReadonlyMap<string, MatchedCexTicker> {
  if (!isFreshCexTimestamp(observedAt, nowMs) || observedAt === null) return new Map();
  const map = new Map<string, MatchedCexTicker>();
  for (const ticker of tickers) {
    const matched = matchCexTickerAsset(ticker);
    if (matched === null) continue;
    const candidate: MatchedCexTicker = {
      exchangeLabel: matched.exchangeLabel,
      rank: matched.rank,
      multiplier: matched.asset.multiplier,
      canonicalSymbol: matched.asset.canonical,
      ticker,
      observedAt,
    };
    const prev = map.get(matched.asset.canonical);
    if (prev === undefined || preferCandidate(candidate, prev)) {
      map.set(matched.asset.canonical, candidate);
    }
  }
  return map;
}

/** Exact bigint funding & basis edge comparing an onchain perp quote to a matched CEX benchmark. */
export function computeClientCexEdge(
  input: {
    readonly symbol: string;
    readonly markPriceUsd: string;
    readonly fundingRateHourlyBps: number | null;
  },
  cexMap: ReadonlyMap<string, MatchedCexTicker>,
  nowMs: number,
): PerpsCexEdge | null {
  const asset = normalizeCanonicalAsset(input.symbol);
  if (asset === null) return null;
  const match = cexMap.get(asset.canonical);
  if (match === undefined || !isFreshCexTimestamp(match.observedAt, nowMs)) return null;

  const onchain1h =
    input.fundingRateHourlyBps === null
      ? null
      : parseSignedScaled(input.fundingRateHourlyBps, RATE_SCALE);
  const onchain24h = onchain1h === null ? null : onchain1h * ONCHAIN_1H_TO_24H;
  const cexPct =
    match.ticker.fundingRatePct === null
      ? null
      : parseSignedScaled(match.ticker.fundingRatePct, RATE_SCALE);
  const cex24h = cexPct === null ? null : cexPct * CEX_8H_PCT_TO_24H_BPS;

  let basisSpreadBps: number | null = null;
  if (match.ticker.priceUsd !== null) {
    const onP = priceE18FromDecimal(input.markPriceUsd);
    const cexP = priceE18FromNumber(match.ticker.priceUsd);
    if (onP.ok && cexP.ok) {
      const lhs = onP.value * match.multiplier;
      const rhs = cexP.value * asset.multiplier;
      if (rhs > 0n) {
        basisSpreadBps = centiBpsBigintToBps(roundNearestDiv((lhs - rhs) * CENTI_BPS_ONE, rhs));
      }
    }
  }

  const fundingEdge24hBps =
    onchain24h !== null && cex24h !== null ? scaledToBps(cex24h - onchain24h) : null;
  if (fundingEdge24hBps === null && basisSpreadBps === null) return null;

  return {
    exchangeLabel: match.exchangeLabel,
    cexMarket: match.ticker.market,
    cexSymbol: match.ticker.symbol,
    cexPriceUsd: match.ticker.priceUsd,
    cexFundingRate24hBps: cex24h === null ? null : scaledToBps(cex24h),
    onchainFundingRate24hBps: onchain24h === null ? null : scaledToBps(onchain24h),
    fundingEdge24hBps,
    basisSpreadBps,
    cexBasisPct: match.ticker.basisPct,
    cexSpreadPct: match.ticker.spreadPct,
    cexOpenInterestUsd: match.ticker.openInterestUsd,
    cexVolume24hUsd: match.ticker.volume24hUsd,
    observedAt: match.observedAt,
  };
}

export function resolveMarketCexEdge(
  market: PerpsMarket,
  cexMap: ReadonlyMap<string, MatchedCexTicker>,
  nowMs: number,
): PerpsCexEdge | null {
  if (
    market.cexEdge !== undefined &&
    market.cexEdge !== null &&
    isFreshCexTimestamp(market.cexEdge.observedAt, nowMs)
  ) {
    return market.cexEdge;
  }
  return computeClientCexEdge(market, cexMap, nowMs);
}

export function cexFunding24hFromPct(fundingRatePct: number | null): number | null {
  if (fundingRatePct === null) return null;
  const scaled = parseSignedScaled(fundingRatePct, RATE_SCALE);
  return scaled === null ? null : scaledToBps(scaled * CEX_8H_PCT_TO_24H_BPS);
}
