/**
 * Reference selection from closed candles (design 4.4 steps 4 and 6). OHLCV stamps are period
 * starts (spike F3), so only candles with `start + interval ≤ cutoff` closed before the fill;
 * the candle containing the fill may hold the fill itself and is never used. The reference is
 * the close of the last such candle; its age upper bound is `blockTime − start`. Until every
 * candle that could end by the cutoff is final (index lag) the answer is `pending`. The band is
 * half the high-low range of the closed candles in the window, over the reference close,
 * floored at the modelling constant; with fewer than 2 distinct prices the window is widened
 * once, and still thin means no band (`thin_pool`), unless the pool passed the reserve guard
 * and the widened window is flat over enough candles: then the band is the floor (0006, rule 5).
 */
import { type CentiBps, type PriceE18, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { ReferenceMethod } from "@upb/core/model/report";
import { BAND_FLOOR_CENTI_BPS, type BandOptions, bandFromWindow } from "@upb/core/report-math";
import { INTERVAL_MS } from "../endpoints/ohlcv";
import type { Candle, CandleSeries } from "../types";
import { BAND_WINDOW_MS, MAX_REFERENCE_AGE_MS, WIDEN_FACTOR } from "./plan-windows";

/** 10 bps: the band's floor for candle methods (core, decision 0003). */
export const CANDLE_BAND_FLOOR = BAND_FLOOR_CENTI_BPS.candles;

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

/** The candle method a series serves: `currency=token` is a pair leg, `usd` a USD leg. */
export function candleMethod(query: CandleSeries["query"]): ReferenceMethod {
  const pair = query.currency === "token";
  if (query.timeframe === "second") return pair ? "pair_1s" : "usd_1s";
  return pair ? "pair_1m" : "usd_1m";
}

/**
 * Core's one band formula over candles: half of (max high − min low) / close in centi-bps,
 * rounded up, floored at 10 bps; null with fewer than 2 distinct prices unless the pool is
 * deep and the window flat (decision 0006, rule 5).
 */
export function bandFromCandles(
  candles: readonly Candle[],
  close: PriceE18,
  method: ReferenceMethod,
  options: BandOptions = {},
): { band: CentiBps | null; distinct: number } {
  const { bandCentiBps, distinctPrices } = bandFromWindow(candles, close, method, options);
  return { band: bandCentiBps, distinct: distinctPrices };
}

export interface SelectOptions {
  /** The fill's block time: ages are measured from it. */
  blockTime: UnixMs;
  /** Candles must close by this time (the fill, or an own trade stepped back from). */
  cutoff?: UnixMs;
  /** Extra history the band window must include (own trade in window, C4). */
  windowFrom?: UnixMs;
  /**
   * The pool passed the reserve guard (decision 0006). Only then may a flat window that is
   * still flat after widening get the floor band. Default false: it stays thin.
   */
  deepPool?: boolean;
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

  const method = candleMethod(series.query);
  const bandFor = (widthMs: number, deepPool: boolean) => {
    const from = Math.min(cutoff - widthMs, options.windowFrom ?? Number.POSITIVE_INFINITY);
    const inWindow = closed.filter((c) => c.start >= from);
    return { from, ...bandFromCandles(inWindow, last.close, method, { deepPool }) };
  };
  let band = bandFor(BAND_WINDOW_MS[timeframe], false);
  // Still one price after widening: the floor in a deep pool (0006, rule 5), else thin_pool.
  if (band.band === null) {
    band = bandFor(BAND_WINDOW_MS[timeframe] * WIDEN_FACTOR, options.deepPool === true);
  }

  return {
    ok: true,
    candle: last,
    ageUpperS: Math.ceil(age / 1000),
    bandCentiBps: band.band,
    distinctPrices: band.distinct,
    window: { from: unixMs(Math.max(0, band.from)), to: unixMs(cutoff) },
  };
}
