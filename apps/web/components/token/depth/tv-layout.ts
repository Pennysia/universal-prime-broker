/**
 * Pure SVG geometry projection for `TradingViewChart`:
 * slices zoomed candles while keeping full-history technical indicator accuracy,
 * builds candle coordinates, volume histogram bars, indicator polylines, and axis ticks.
 */

import { round1 } from "./chart-geometry";
import { barAt } from "./chart-overlays";
import type { TvIndicatorId } from "./TradingViewLegend";
import {
  buildTvBandPath,
  buildTvLinePath,
  computeBollinger,
  computeEma,
  computeSma,
} from "./tv-indicators";
import type { CandlePoint, SeriesPoint } from "./types";

export const TV_W = 720;
export const TV_H = 296;
export const TV_PAD_L = 6;
export const TV_PAD_T = 10;
export const TV_PAD_B = 26;
export const TV_AXIS_W = 76;
export const TV_PLOT_W = TV_W - TV_PAD_L - TV_AXIS_W;
export const TV_PLOT_H = TV_H - TV_PAD_T - TV_PAD_B;
export const TV_BASE_Y = TV_PAD_T + TV_PLOT_H;
export const TV_MIN_ZOOM = 16;

const VOL_RATIO = 0.2;
const PRICE_H = TV_PLOT_H * (1 - VOL_RATIO - 0.04);
const Y_TICKS = 5;
const X_TICKS = 6;

export interface TvCandleBar {
  readonly t: number;
  readonly x: number;
  readonly yHigh: number;
  readonly yLow: number;
  readonly yTop: number;
  readonly bodyH: number;
  readonly up: boolean;
  readonly volH: number;
  readonly volUsd: number | null;
}

export interface TvPlotModel {
  readonly slice: readonly CandlePoint[];
  readonly bars: readonly TvCandleBar[];
  readonly xs: readonly number[];
  readonly slotW: number;
  readonly bodyW: number;
  readonly domLo: number;
  readonly domHi: number;
  readonly yTicks: readonly { readonly y: number; readonly value: number }[];
  readonly xTicks: readonly { readonly x: number; readonly t: number }[];
  readonly ema9: readonly (number | null)[];
  readonly ema21: readonly (number | null)[];
  readonly ma50: readonly (number | null)[];
  readonly bbMid: readonly (number | null)[];
  readonly ema9Path: string;
  readonly ema21Path: string;
  readonly ma50Path: string;
  readonly bbArea: string;
  readonly bbUpperPath: string;
  readonly bbMidPath: string;
  readonly bbLowerPath: string;
  readonly lastY: number;
  readonly lastUp: boolean;
  readonly yToPrice: (y: number) => number;
}

export function buildTvPlotModel(
  candles: readonly CandlePoint[],
  visibleCount: number,
  indicatorsOn: ReadonlySet<TvIndicatorId>,
  volumePoints: readonly SeriesPoint[],
  volumePeriodMs: number | null,
): TvPlotModel {
  const fullEma9 = computeEma(candles, 9);
  const fullEma21 = computeEma(candles, 21);
  const fullMa50 = computeSma(candles, 50);
  const fullBb = computeBollinger(candles, 20, 2);

  const count = Math.min(
    candles.length,
    Math.max(Math.min(TV_MIN_ZOOM, candles.length), visibleCount),
  );
  const offset = Math.max(0, candles.length - count);
  const slice = candles.slice(offset);
  const ema9 = fullEma9.slice(offset);
  const ema21 = fullEma21.slice(offset);
  const ma50 = fullMa50.slice(offset);
  const bbUpper = fullBb.upper.slice(offset);
  const bbMid = fullBb.mid.slice(offset);
  const bbLower = fullBb.lower.slice(offset);

  const volumes = slice.map((c) => {
    if (c.v !== null && Number.isFinite(c.v) && c.v >= 0) return c.v;
    return volumePeriodMs !== null && volumePoints.length > 0
      ? barAt(volumePoints, volumePeriodMs, c.t)
      : null;
  });

  let minP = Number.POSITIVE_INFINITY;
  let maxP = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < slice.length; i += 1) {
    const c = slice[i];
    if (!c) continue;
    minP = Math.min(minP, c.l);
    maxP = Math.max(maxP, c.h);
    if (indicatorsOn.has("bb")) {
      const u = bbUpper[i];
      const l = bbLower[i];
      if (u !== null && u !== undefined) maxP = Math.max(maxP, u);
      if (l !== null && l !== undefined) minP = Math.min(minP, l);
    }
  }
  const rawSpan = maxP - minP;
  const pad = rawSpan > 0 ? rawSpan * 0.06 : Math.max(Math.abs(maxP) * 0.01, 1e-6);
  const domLo = minP - pad;
  const domHi = maxP + pad;
  const domSpan = domHi - domLo;

  const n = slice.length;
  const slotW = TV_PLOT_W / Math.max(1, n);
  const bodyW = Math.max(2, Math.min(10, round1(slotW * 0.68)));
  const xs = slice.map((_, i) => round1(TV_PAD_L + (i + 0.5) * slotW));
  const toY = (v: number): number =>
    domSpan === 0
      ? round1(TV_PAD_T + PRICE_H / 2)
      : round1(TV_PAD_T + (1 - (v - domLo) / domSpan) * PRICE_H);
  const yToPrice = (y: number): number => domHi - ((y - TV_PAD_T) / PRICE_H) * domSpan;

  const maxVol = volumes.reduce<number>((acc, v) => (v !== null && v > acc ? v : acc), 0);
  const volBandH = TV_PLOT_H * VOL_RATIO;

  const bars: TvCandleBar[] = slice.map((c, i) => {
    const yO = toY(c.o);
    const yC = toY(c.c);
    const volUsd = volumes[i] ?? null;
    const volH =
      maxVol > 0 && volUsd !== null && volUsd > 0
        ? Math.max(1.5, round1((volUsd / maxVol) * volBandH))
        : 0;
    return {
      t: c.t,
      x: xs[i] ?? TV_PAD_L,
      yHigh: toY(c.h),
      yLow: toY(c.l),
      yTop: round1(Math.min(yO, yC)),
      bodyH: round1(Math.max(1.2, Math.abs(yC - yO))),
      up: c.c >= c.o,
      volH,
      volUsd,
    };
  });

  const mapY = (arr: readonly (number | null)[]) => arr.map((v) => (v === null ? null : toY(v)));
  const bbU = indicatorsOn.has("bb") ? mapY(bbUpper) : [];
  const bbM = indicatorsOn.has("bb") ? mapY(bbMid) : [];
  const bbL = indicatorsOn.has("bb") ? mapY(bbLower) : [];

  const yTicks = Array.from({ length: Y_TICKS }, (_, idx) => {
    const frac = idx / (Y_TICKS - 1);
    return { y: round1(TV_PAD_T + frac * PRICE_H), value: domHi - frac * domSpan };
  });
  const xCount = Math.min(X_TICKS, n);
  const xTicks = Array.from({ length: xCount }, (_, idx) => {
    const i = xCount <= 1 ? 0 : Math.round((idx / (xCount - 1)) * (n - 1));
    return { x: xs[i] ?? TV_PAD_L, t: slice[i]?.t ?? 0 };
  });

  const last = slice[n - 1] ?? null;
  return {
    slice,
    bars,
    xs,
    slotW,
    bodyW,
    domLo,
    domHi,
    yTicks,
    xTicks,
    ema9,
    ema21,
    ma50,
    bbMid,
    ema9Path: indicatorsOn.has("ema9") ? buildTvLinePath(xs, mapY(ema9)) : "",
    ema21Path: indicatorsOn.has("ema21") ? buildTvLinePath(xs, mapY(ema21)) : "",
    ma50Path: indicatorsOn.has("ma50") ? buildTvLinePath(xs, mapY(ma50)) : "",
    bbArea: indicatorsOn.has("bb") ? buildTvBandPath(xs, bbU, bbL) : "",
    bbUpperPath: indicatorsOn.has("bb") ? buildTvLinePath(xs, bbU) : "",
    bbMidPath: indicatorsOn.has("bb") ? buildTvLinePath(xs, bbM) : "",
    bbLowerPath: indicatorsOn.has("bb") ? buildTvLinePath(xs, bbL) : "",
    lastY: last ? toY(last.c) : TV_PAD_T,
    lastUp: last ? last.c >= last.o : true,
    yToPrice,
  };
}
