/**
 * How a fill is judged against the market (decision 0003): the reference band from a window of
 * candles, and the fill's cost. Every modelling constant lives here, in one place.
 */
import { ceilDiv } from "./bps";
import type { CentiBps, PriceE18 } from "./model/amount";
import type { ReferenceMethod } from "./model/report";

/** The band is never narrower than this: 10 bps for candles, 50 bps for a prior trade. */
export const BAND_FLOOR_CENTI_BPS: Readonly<Record<"candles" | "prior_trade", CentiBps>> = {
  candles: 1_000n as CentiBps,
  prior_trade: 5_000n as CentiBps,
};
/** The window W before the fill: 10 s for 1-second candles, 180 s for minute candles. */
export const BAND_WINDOW_MS = { second: 10_000, minute: 180_000 } as const;
/** With too few distinct prices the window is widened once, by this factor. */
export const BAND_WIDEN_FACTOR = 3;
/** A band needs at least this many distinct prices in its window. */
export const MIN_DISTINCT_PRICES = 2;

/** A candle's range, or a trade (high = low = its price). Opens are never used (spike F4). */
export interface BandPoint {
  high: PriceE18;
  low: PriceE18;
}

export interface Band {
  /** Null when the window has fewer than MIN_DISTINCT_PRICES prices (thin_pool). Never 0. */
  bandCentiBps: CentiBps | null;
  distinctPrices: number;
}

export function bandFloor(method: ReferenceMethod): CentiBps {
  return method === "prior_trade" ? BAND_FLOOR_CENTI_BPS.prior_trade : BAND_FLOOR_CENTI_BPS.candles;
}

/**
 * Half of (max high − min low) / close over the window's closed, final candles, in centi-bps,
 * rounded up and never below the method's floor. Null with fewer than 2 distinct prices.
 */
export function bandFromWindow(
  points: readonly BandPoint[],
  close: PriceE18,
  method: ReferenceMethod,
): Band {
  if (close <= 0n) throw new RangeError("band: close must be > 0");
  const distinct = new Set<bigint>();
  let maxHigh = 0n;
  let minLow: bigint | null = null;
  for (const { high, low } of points) {
    if (low <= 0n || high < low) throw new RangeError("band: a candle needs high ≥ low > 0");
    distinct.add(high).add(low);
    if (high > maxHigh) maxHigh = high;
    if (minLow === null || low < minLow) minLow = low;
  }
  if (distinct.size < MIN_DISTINCT_PRICES || minLow === null) {
    return { bandCentiBps: null, distinctPrices: distinct.size };
  }
  const half = ceilDiv((maxHigh - minLow) * 1_000_000n, 2n * close);
  let band = bandFloor(method) as bigint;
  if (half > band) band = half;
  return { bandCentiBps: band as CentiBps, distinctPrices: distinct.size };
}

/** The two legs of a usd_* reference: their bands add. Null when either is null. */
export function addBands(a: CentiBps | null, b: CentiBps | null): CentiBps | null {
  return a === null || b === null ? null : ((a + b) as CentiBps);
}
