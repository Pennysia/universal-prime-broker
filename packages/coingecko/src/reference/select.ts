/**
 * Reference selection from closed candles (design 4.4 steps 4 and 6). OHLCV stamps are period
 * starts (spike F3), so only candles with `start + interval ≤ cutoff` closed before the fill;
 * the candle containing the fill may hold the fill itself and is never used. The reference is
 * the close of the last such candle; its age upper bound is `blockTime − start`. Until every
 * candle that could end by the cutoff is final (index lag) the answer is `pending`. The band is
 * half the high-low range of the closed candles in the window, over the reference close,
 * floored at the modelling constant; with fewer than 2 distinct prices the window is widened
 * once, and still thin means no band (`thin_pool`).
 */
import { type CentiBps, centiBps, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { INTERVAL_MS } from "../endpoints/ohlcv";
import type { Candle, CandleSeries } from "../types";
import { BAND_WINDOW_MS, MAX_REFERENCE_AGE_MS, WIDEN_FACTOR } from "./plan-windows";

/** 10 bps: the band's floor for candle methods (listed in the README's Assumptions). */
export const CANDLE_BAND_FLOOR = centiBps(1_000n);
const FULL = 1_000_000n;

export type Selection =
  | {
      ok: true;
      candle: Candle;
      /** blockTime − candle start, rounded up to whole seconds. */
      ageUpperS: number;
      /** Null when the window stayed thin after widening (thin_pool). */
      bandCentiBps: CentiBps | null;
      distinctPrices: number;
      window: { from: UnixMs; to: UnixMs };
    }
  | { ok: false; reason: "pending" | "no_candle" | "stale" };

/**
 * Half of (max high − min low) / close in centi-bps, rounded up (wider is the safe side),
 * floored at `floor`. Null with fewer than 2 distinct prices. Stands in for core's
 * bandFromWindow until it lands.
 */
export function bandFromCandles(
  candles: readonly Candle[],
  close: bigint,
  floor: CentiBps,
): { band: CentiBps | null; distinct: number } {
  const prices = new Set<bigint>();
  for (const c of candles) {
    prices.add(c.high);
    prices.add(c.low);
    prices.add(c.close);
  }
  if (prices.size < 2 || close <= 0n) return { band: null, distinct: prices.size };
  let high = 0n;
  let low = -1n;
  for (const c of candles) {
    if (c.high > high) high = c.high;
    if (low < 0n || c.low < low) low = c.low;
  }
  const numerator = (high - low) * FULL;
  const denominator = 2n * close;
  const raw = (numerator + denominator - 1n) / denominator;
  return { band: centiBps(raw > floor ? raw : floor), distinct: prices.size };
}

export interface SelectOptions {
  /** The fill's block time: ages are measured from it. */
  blockTime: UnixMs;
  /** Candles must close by this time (the fill, or an own trade stepped back from). */
  cutoff?: UnixMs;
  /** Extra history the band window must include (own trade in window, C4). */
  windowFrom?: UnixMs;
}

export function selectReference(series: CandleSeries, options: SelectOptions): Selection {
  const timeframe = series.query.timeframe;
  const interval = INTERVAL_MS[timeframe];
  const cutoff = options.cutoff ?? options.blockTime;
  // The newest candle that could have closed by the cutoff ends here; until it is final a
  // late-indexed trade could still change (or create) the reference.
  const lastPossibleEnd = Math.floor(cutoff / interval) * interval;
  if (series.fetchedAt - lastPossibleEnd < INDEX_LAG_MS) return { ok: false, reason: "pending" };

  const closed = series.candles.filter((c) => c.start + interval <= cutoff);
  const last = closed.at(-1);
  if (last === undefined) return { ok: false, reason: "no_candle" };
  const age = options.blockTime - last.start;
  if (age > MAX_REFERENCE_AGE_MS[timeframe]) return { ok: false, reason: "stale" };

  const bandFor = (widthMs: number) => {
    const from = Math.min(cutoff - widthMs, options.windowFrom ?? Number.POSITIVE_INFINITY);
    const inWindow = closed.filter((c) => c.start >= from);
    return { from, ...bandFromCandles(inWindow, last.close, CANDLE_BAND_FLOOR) };
  };
  let band = bandFor(BAND_WINDOW_MS[timeframe]);
  if (band.band === null) band = bandFor(BAND_WINDOW_MS[timeframe] * WIDEN_FACTOR);

  return {
    ok: true,
    candle: last,
    ageUpperS: Math.ceil(age / 1000),
    bandCentiBps: band.band,
    distinctPrices: band.distinct,
    window: { from: unixMs(Math.max(0, band.from)), to: unixMs(cutoff) },
  };
}
