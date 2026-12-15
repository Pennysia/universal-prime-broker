/**
 * Strict canonical matching of CoinGecko `derivatives.tickers` to Pennysia perp base assets.
 * Recognizes major CEX venues only (excluding DEX/onchain venues), validates USD-quoted
 * perpetual contracts, preserves unit multipliers (e.g. 1000BONK/kBONK), and gates freshness
 * by `MAX_AGE_MS.shopGate`. Fails closed to null on any ambiguity or stale timestamp.
 */
import type { DerivativeTicker } from "@upb/coingecko/endpoints/derivatives";
import type { UnixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { MAX_FUTURE_SKEW_MS } from "@upb/core/observed";
import type { PerpsCexBenchmark } from "./types";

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

export interface CexExchangeSpec {
  readonly pattern: RegExp;
  readonly label: string;
  readonly rank: number;
}

const MAJOR_CEX_EXCHANGES: readonly CexExchangeSpec[] = [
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

const USD_PERP_SYMBOL_RE =
  /^(1000|1M)?([A-Z0-9]{2,12})(?:[-_/]?(USDT|USDC|USD))(?:[-_/]?(?:PERP|SWAP|PERPETUAL|UMCBL))?$/;
const PERP_ONLY_SYMBOL_RE = /^(1000|1M)?([A-Z0-9]{2,12})[-_/]PERP$/;
const CLEAN_ASSET_RE = /^[A-Z0-9]{1,16}$/;

export interface CanonicalAsset {
  readonly canonical: string;
  readonly multiplier: bigint;
}

export interface MatchedCexContract {
  readonly rank: number;
  readonly multiplier: bigint;
  readonly benchmark: PerpsCexBenchmark;
}

/** Normalizes a perp symbol or indexId into its canonical base asset and unit multiplier. */
export function normalizePerpAsset(raw: string | null | undefined): CanonicalAsset | null {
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

/** Recognizes a major CEX exchange name (explicitly excludes onchain DEX venues). */
export function matchCexExchange(market: string): CexExchangeSpec | null {
  const trimmed = market.trim();
  for (const spec of MAJOR_CEX_EXCHANGES) {
    if (spec.pattern.test(trimmed)) return spec;
  }
  return null;
}

/** Strictly parses a CEX USD-quoted perpetual ticker into its canonical asset and multiplier. */
export function parseCexContractAsset(ticker: DerivativeTicker): CanonicalAsset | null {
  const sym = ticker.symbol.trim().toUpperCase();
  const usdMatch = USD_PERP_SYMBOL_RE.exec(sym);
  const perpMatch = usdMatch === null ? PERP_ONLY_SYMBOL_RE.exec(sym) : null;
  const match = usdMatch ?? perpMatch;
  if (match === null) return null;

  const prefix = match[1] ?? "";
  const rawBase = match[2] ?? "";
  const symAsset = normalizePerpAsset(`${prefix}${rawBase}`);
  if (symAsset === null) return null;

  if (ticker.indexId !== null) {
    const idxAsset = normalizePerpAsset(ticker.indexId);
    if (idxAsset === null || idxAsset.canonical !== symAsset.canonical) return null;
  } else if (perpMatch !== null) {
    return null;
  }
  return symAsset;
}

/** Checks that a CEX benchmark timestamp is fresh under `MAX_AGE_MS.shopGate`. */
export function isCexObservationFresh(
  observedAt: UnixMs | null | undefined,
  now: UnixMs,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): observedAt is UnixMs {
  if (observedAt === null || observedAt === undefined || !Number.isFinite(observedAt)) return false;
  const age = now - observedAt;
  return age <= maxAgeMs && age >= -MAX_FUTURE_SKEW_MS;
}

function isBetterCandidate(next: MatchedCexContract, current: MatchedCexContract): boolean {
  const nextHasFunding = next.benchmark.fundingRatePct !== null;
  const curHasFunding = current.benchmark.fundingRatePct !== null;
  if (nextHasFunding !== curHasFunding) return nextHasFunding;

  const nextTier1 = next.rank <= 3;
  const curTier1 = current.rank <= 3;
  if (nextTier1 !== curTier1) return nextTier1;

  const nextOi = next.benchmark.openInterestUsd ?? -1;
  const curOi = current.benchmark.openInterestUsd ?? -1;
  if (nextOi !== curOi) return nextOi > curOi;

  if (next.rank !== current.rank) return next.rank < current.rank;
  return (next.benchmark.volume24hUsd ?? -1) > (current.benchmark.volume24hUsd ?? -1);
}

/** Indexes all 40 CoinGecko derivative tickers into the single best major-CEX match per asset. */
export function buildCexBenchmarkMap(
  tickers: readonly DerivativeTicker[],
  observedAt: UnixMs | null,
  now: UnixMs,
  funding24hBpsOf: (fundingRatePct: number | null) => number | null,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): ReadonlyMap<string, MatchedCexContract> {
  if (!isCexObservationFresh(observedAt, now, maxAgeMs)) return new Map();
  const bestByCanonical = new Map<string, MatchedCexContract>();

  for (const ticker of tickers) {
    const exchange = matchCexExchange(ticker.market);
    if (exchange === null) continue;
    const asset = parseCexContractAsset(ticker);
    if (asset === null) continue;

    const candidate: MatchedCexContract = {
      rank: exchange.rank,
      multiplier: asset.multiplier,
      benchmark: {
        exchangeLabel: exchange.label,
        market: ticker.market,
        symbol: ticker.symbol,
        canonicalSymbol: asset.canonical,
        indexId: ticker.indexId,
        priceUsd: ticker.priceUsd,
        fundingRatePct: ticker.fundingRatePct,
        fundingRate24hBps: funding24hBpsOf(ticker.fundingRatePct),
        basisPct: ticker.basisPct,
        spreadPct: ticker.spreadPct,
        openInterestUsd: ticker.openInterestUsd,
        volume24hUsd: ticker.volume24hUsd,
        observedAt,
      },
    };
    const existing = bestByCanonical.get(asset.canonical);
    if (existing === undefined || isBetterCandidate(candidate, existing)) {
      bestByCanonical.set(asset.canonical, candidate);
    }
  }
  return bestByCanonical;
}
