/**
 * Pure technical indicator calculations over live OHLCV candles for `TradingViewChart`.
 * Leading warmup bars fail closed to `null` (never synthesized).
 */

import type { CandlePoint } from "./types";

export interface BollingerSeries {
  readonly upper: readonly (number | null)[];
  readonly mid: readonly (number | null)[];
  readonly lower: readonly (number | null)[];
}

/** Simple Moving Average over candle closes; `null` during leading warmup bars. */
export function computeSma(candles: readonly CandlePoint[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (!Number.isInteger(period) || period < 1 || candles.length < period) return out;
  let sum = 0;
  let validInWindow = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]?.c;
    if (c !== undefined && Number.isFinite(c)) {
      sum += c;
      validInWindow += 1;
    }
    if (i >= period) {
      const old = candles[i - period]?.c;
      if (old !== undefined && Number.isFinite(old)) {
        sum -= old;
        validInWindow -= 1;
      }
    }
    if (i >= period - 1 && validInWindow === period) {
      out[i] = sum / period;
    }
  }
  return out;
}

/** Exponential Moving Average seeded with the initial `period`-bar SMA; `null` during warmup. */
export function computeEma(candles: readonly CandlePoint[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (!Number.isInteger(period) || period < 1 || candles.length < period) return out;
  let seedSum = 0;
  for (let i = 0; i < period; i += 1) {
    const c = candles[i]?.c;
    if (c === undefined || !Number.isFinite(c)) return out;
    seedSum += c;
  }
  const k = 2 / (period + 1);
  let ema = seedSum / period;
  out[period - 1] = ema;
  for (let i = period; i < candles.length; i += 1) {
    const c = candles[i]?.c;
    if (c === undefined || !Number.isFinite(c)) {
      out[i] = null;
      continue;
    }
    ema = c * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/** Bollinger Bands (`mid = SMA(period)`, `upper/lower = mid ± mult * stddev`). */
export function computeBollinger(
  candles: readonly CandlePoint[],
  period = 20,
  mult = 2,
): BollingerSeries {
  const len = candles.length;
  const upper: (number | null)[] = new Array(len).fill(null);
  const mid: (number | null)[] = new Array(len).fill(null);
  const lower: (number | null)[] = new Array(len).fill(null);
  if (!Number.isInteger(period) || period < 2 || len < period || !(mult > 0)) {
    return { upper, mid, lower };
  }
  const sma = computeSma(candles, period);
  for (let i = period - 1; i < len; i += 1) {
    const mean = sma[i];
    if (mean === null || mean === undefined) continue;
    let sqSum = 0;
    let ok = true;
    for (let j = i - period + 1; j <= i; j += 1) {
      const c = candles[j]?.c;
      if (c === undefined || !Number.isFinite(c)) {
        ok = false;
        break;
      }
      const diff = c - mean;
      sqSum += diff * diff;
    }
    if (!ok) continue;
    const std = Math.sqrt(sqSum / period);
    mid[i] = mean;
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
  }
  return { upper, mid, lower };
}

/** Builds a segmented SVG polyline path (`M x y L x y`), breaking cleanly across `null` values. */
export function buildTvLinePath(xs: readonly number[], ys: readonly (number | null)[]): string {
  let d = "";
  let open = false;
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === null || y === undefined) {
      open = false;
      continue;
    }
    d += open ? `L${x} ${y}` : `M${x} ${y}`;
    open = true;
  }
  return d;
}

/** Builds a closed SVG polygon path between Bollinger `upperYs` and `lowerYs` where both exist. */
export function buildTvBandPath(
  xs: readonly number[],
  upperYs: readonly (number | null)[],
  lowerYs: readonly (number | null)[],
): string {
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i];
    const uy = upperYs[i];
    const ly = lowerYs[i];
    if (x === undefined || uy === null || uy === undefined || ly === null || ly === undefined) {
      continue;
    }
    top.push(`${x} ${uy}`);
    bottom.push(`${x} ${ly}`);
  }
  if (top.length < 2) return "";
  bottom.reverse();
  return `M${top.join("L")}L${bottom.join("L")}Z`;
}
