/**
 * Pure exact-bigint CEX-vs-Onchain perpetual funding edge (bps/24h) and basis spread (bps).
 * Compares Pennysia's 10 perp venues against CoinGecko's top 40 `derivatives.tickers` major-CEX
 * benchmarks (Binance / Bybit / OKX / etc.), failing closed to null when unmatched or stale.
 */
import type { DerivativesLoader, DerivativeTicker } from "@upb/coingecko/endpoints/derivatives";
import { CENTI_BPS_ONE, ceilDiv, floorDiv } from "@upb/core/bps";
import {
  parseDecimal,
  plainDecimalFromNumber,
  priceE18FromDecimal,
  priceE18FromNumber,
} from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import {
  buildCexBenchmarkMap,
  isCexObservationFresh,
  type MatchedCexContract,
  normalizePerpAsset,
} from "./cex-match";
import type { PerpsCexBenchmark, PerpsCexEdge, PerpsMarket, PerpsOrderPreview } from "./types";

const RATE_SCALE = 8;
const RATE_TO_CENTI_BPS = 1_000_000n;
const CEX_8H_PCT_TO_24H_BPS = 300n; // 1% = 100 bps, 3 x 8h intervals per 24h
const ONCHAIN_1H_TO_24H = 24n;

function roundNearestDiv(n: bigint, d: bigint): bigint {
  return n >= 0n ? floorDiv(n * 2n + d, d * 2n) : ceilDiv(n * 2n - d, d * 2n);
}

function parseSignedScaled(value: number, scale: number): bigint | null {
  if (!Number.isFinite(value)) return null;
  const negative = value < 0;
  const plain = plainDecimalFromNumber(Math.abs(value));
  if (plain === null) return null;
  const parsed = parseDecimal(plain, scale, "truncate");
  if (!parsed.ok) return null;
  return negative ? -parsed.value : parsed.value;
}

function cexFunding24hScaled(fundingRatePct: number | null): bigint | null {
  if (fundingRatePct === null) return null;
  const pctScaled = parseSignedScaled(fundingRatePct, RATE_SCALE);
  return pctScaled === null ? null : pctScaled * CEX_8H_PCT_TO_24H_BPS;
}

function scaledToBps(scaled: bigint): number {
  const centiBps = roundNearestDiv(scaled, RATE_TO_CENTI_BPS);
  const value = Number(centiBps) / 100;
  return Object.is(value, -0) ? 0 : value;
}

function cexFunding24hBps(fundingRatePct: number | null): number | null {
  const scaled = cexFunding24hScaled(fundingRatePct);
  return scaled === null ? null : scaledToBps(scaled);
}

/** Selects the best canonical major-CEX benchmark per base asset from all 40 CoinGecko tickers. */
export function selectCexBenchmarks(
  tickers: readonly DerivativeTicker[],
  observedAt: UnixMs | null,
  now: UnixMs,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): Readonly<Record<string, PerpsCexBenchmark>> {
  const map = buildCexBenchmarkMap(tickers, observedAt, now, cexFunding24hBps, maxAgeMs);
  const out: Record<string, PerpsCexBenchmark> = {};
  for (const [key, entry] of map) out[key] = entry.benchmark;
  return out;
}

/** Exact bigint basis spread in bps: `(onchainMark - cexPrice) / cexPrice`, unit-normalized. */
export function computeBasisSpreadBps(
  onchainMarkPriceUsd: string,
  onchainMultiplier: bigint,
  cexPriceUsd: number | null,
  cexMultiplier: bigint,
): number | null {
  if (cexPriceUsd === null || onchainMultiplier <= 0n || cexMultiplier <= 0n) return null;
  const onchainParsed = priceE18FromDecimal(onchainMarkPriceUsd);
  const cexParsed = priceE18FromNumber(cexPriceUsd);
  if (!onchainParsed.ok || !cexParsed.ok) return null;

  const lhs = onchainParsed.value * cexMultiplier;
  const rhs = cexParsed.value * onchainMultiplier;
  if (rhs <= 0n) return null;
  const centiBps = roundNearestDiv((lhs - rhs) * CENTI_BPS_ONE, rhs);
  const bps = Number(centiBps) / 100;
  return Object.is(bps, -0) ? 0 : bps;
}

/** Exact bigint funding edge in bps/24h: `cex24hBps - onchain24hBps` (+ = onchain cheaper for longs). */
export function computeFundingEdge24hBps(
  onchainFundingHourlyBps: number | null,
  cexFundingRatePct: number | null,
): {
  readonly onchainFundingRate24hBps: number | null;
  readonly cexFundingRate24hBps: number | null;
  readonly fundingEdge24hBps: number | null;
} {
  const onchain1h =
    onchainFundingHourlyBps === null
      ? null
      : parseSignedScaled(onchainFundingHourlyBps, RATE_SCALE);
  const onchain24h = onchain1h === null ? null : onchain1h * ONCHAIN_1H_TO_24H;
  const cex24h = cexFunding24hScaled(cexFundingRatePct);

  return {
    onchainFundingRate24hBps: onchain24h === null ? null : scaledToBps(onchain24h),
    cexFundingRate24hBps: cex24h === null ? null : scaledToBps(cex24h),
    fundingEdge24hBps:
      onchain24h !== null && cex24h !== null ? scaledToBps(cex24h - onchain24h) : null,
  };
}

function buildEdge(
  symbol: string,
  markPriceUsd: string,
  fundingRateHourlyBps: number | null,
  cexMap: ReadonlyMap<string, MatchedCexContract>,
  now: UnixMs,
  maxAgeMs: number,
): PerpsCexEdge | null {
  const onchainAsset = normalizePerpAsset(symbol);
  if (onchainAsset === null) return null;
  const match = cexMap.get(onchainAsset.canonical);
  if (match === undefined || !isCexObservationFresh(match.benchmark.observedAt, now, maxAgeMs)) {
    return null;
  }

  const funding = computeFundingEdge24hBps(fundingRateHourlyBps, match.benchmark.fundingRatePct);
  const basisSpreadBps = computeBasisSpreadBps(
    markPriceUsd,
    onchainAsset.multiplier,
    match.benchmark.priceUsd,
    match.multiplier,
  );
  if (funding.fundingEdge24hBps === null && basisSpreadBps === null) return null;

  return {
    exchangeLabel: match.benchmark.exchangeLabel,
    cexMarket: match.benchmark.market,
    cexSymbol: match.benchmark.symbol,
    cexPriceUsd: match.benchmark.priceUsd,
    cexFundingRate24hBps: funding.cexFundingRate24hBps,
    onchainFundingRate24hBps: funding.onchainFundingRate24hBps,
    fundingEdge24hBps: funding.fundingEdge24hBps,
    basisSpreadBps,
    cexBasisPct: match.benchmark.basisPct,
    cexSpreadPct: match.benchmark.spreadPct,
    cexOpenInterestUsd: match.benchmark.openInterestUsd,
    cexVolume24hUsd: match.benchmark.volume24hUsd,
    observedAt: match.benchmark.observedAt,
  };
}

/** Computes CEX funding & basis edge for a single Pennysia perp market against all 40 CEX tickers. */
export function computePerpsMarketCexEdge(
  market: Pick<PerpsMarket, "symbol" | "markPriceUsd" | "fundingRateHourlyBps">,
  tickers: readonly DerivativeTicker[],
  observedAt: UnixMs | null,
  now: UnixMs,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): PerpsCexEdge | null {
  const cexMap = buildCexBenchmarkMap(tickers, observedAt, now, cexFunding24hBps, maxAgeMs);
  return buildEdge(
    market.symbol,
    market.markPriceUsd,
    market.fundingRateHourlyBps,
    cexMap,
    now,
    maxAgeMs,
  );
}

/** Enriches a `marketsBySymbol` map with canonical CEX edges and returns matched CEX benchmarks. */
export function annotateMarketsWithCexEdge(
  marketsBySymbol: Readonly<Record<string, readonly PerpsMarket[]>>,
  tickers: readonly DerivativeTicker[],
  observedAt: UnixMs | null,
  now: UnixMs,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): {
  readonly marketsBySymbol: Record<string, PerpsMarket[]>;
  readonly cexBenchmarks: Readonly<Record<string, PerpsCexBenchmark>>;
} {
  const cexMap = buildCexBenchmarkMap(tickers, observedAt, now, cexFunding24hBps, maxAgeMs);
  const cexBenchmarks: Record<string, PerpsCexBenchmark> = {};
  for (const [key, entry] of cexMap) cexBenchmarks[key] = entry.benchmark;

  const annotated: Record<string, PerpsMarket[]> = {};
  for (const [symbol, rows] of Object.entries(marketsBySymbol)) {
    annotated[symbol] = rows.map((row) => ({
      ...row,
      cexEdge: buildEdge(
        row.symbol,
        row.markPriceUsd,
        row.fundingRateHourlyBps,
        cexMap,
        now,
        maxAgeMs,
      ),
    }));
  }
  return { marketsBySymbol: annotated, cexBenchmarks };
}

/** Annotates ranked order previews with canonical CEX funding & basis edge (fail-closed null). */
export function annotatePreviewsWithCexEdge(
  previews: readonly PerpsOrderPreview[],
  tickers: readonly DerivativeTicker[],
  observedAt: UnixMs | null,
  now: UnixMs,
  maxAgeMs: number = MAX_AGE_MS.shopGate,
): PerpsOrderPreview[] {
  const cexMap = buildCexBenchmarkMap(tickers, observedAt, now, cexFunding24hBps, maxAgeMs);
  return previews.map((preview) => ({
    ...preview,
    cexEdge: buildEdge(
      preview.symbol,
      preview.entryPriceUsd,
      preview.fundingRateHourlyBps,
      cexMap,
      now,
      maxAgeMs,
    ),
  }));
}

export interface CexSnapshot {
  readonly tickers: readonly DerivativeTicker[];
  readonly observedAt: UnixMs | null;
}

/** Loads all 40 CoinGecko derivative tickers non-blocking and fails closed to empty on error. */
export async function loadCexSnapshot(
  derivatives: DerivativesLoader | undefined,
  now: UnixMs,
): Promise<CexSnapshot> {
  if (derivatives === undefined) return { tickers: [], observedAt: null };
  try {
    const res = await derivatives.tickers("interactive");
    if (!res.ok || res.value.length === 0) return { tickers: [], observedAt: null };
    return { tickers: res.value, observedAt: now };
  } catch {
    return { tickers: [], observedAt: null };
  }
}
