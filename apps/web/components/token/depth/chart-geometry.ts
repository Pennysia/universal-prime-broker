/**
 * Pure SVG coordinate projection and tick generation for `MultiRangeChartPlot`.
 */

import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import type { CandlePoint, ChartMetric } from "./types";

export const SVG_W = 720;
export const SVG_H = 264;
export const PAD_LEFT = 6;
export const Y_AXIS_W = 78;
export const PAD_TOP = 16;
export const PAD_BOTTOM = 28;
export const PLOT_W = SVG_W - PAD_LEFT - Y_AXIS_W;
export const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;
export const BASE_Y = PAD_TOP + PLOT_H;
const VOL_H = 28;
const Y_TICKS = 5;
const X_TICKS = 6;

export const round1 = (value: number) => Math.round(value * 10) / 10;

export interface PlottedCandle {
  readonly x: number;
  readonly y: number;
  readonly yOpen: number;
  readonly yHigh: number;
  readonly yLow: number;
  readonly volH: number;
  readonly candle: CandlePoint;
}

export interface ChartGeometry {
  readonly points: readonly PlottedCandle[];
  readonly linePath: string;
  readonly areaPath: string;
  readonly min: number;
  readonly max: number;
  readonly barW: number;
  readonly yTicks: readonly { readonly y: number; readonly value: number }[];
  readonly xTicks: readonly { readonly x: number; readonly t: number }[];
}

function buildLinePath(points: readonly PlottedCandle[]): string {
  const first = points[0];
  if (!first) return "";
  let path = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length; i += 1) {
    const pt = points[i];
    if (pt) path += `L${pt.x} ${pt.y}`;
  }
  return path;
}

export function buildCandleGeometry(
  candles: readonly CandlePoint[],
  useHighLow = false,
): ChartGeometry {
  const minVal = useHighLow
    ? Math.min(...candles.map((c) => c.l))
    : Math.min(...candles.map((c) => c.c));
  const maxVal = useHighLow
    ? Math.max(...candles.map((c) => c.h))
    : Math.max(...candles.map((c) => c.c));
  const span = maxVal - minVal;
  const maxVol = candles.reduce((acc, c) => (c.v !== null && c.v > acc ? c.v : acc), 0);
  const lastIdx = Math.max(1, candles.length - 1);

  const toY = (v: number): number =>
    span === 0
      ? round1(PAD_TOP + PLOT_H / 2)
      : round1(PAD_TOP + (1 - (v - minVal) / span) * PLOT_H);

  const points: PlottedCandle[] = candles.map((candle, i) => ({
    x: round1(PAD_LEFT + (i / lastIdx) * PLOT_W),
    y: toY(candle.c),
    yOpen: toY(candle.o),
    yHigh: toY(candle.h),
    yLow: toY(candle.l),
    volH: maxVol > 0 && candle.v !== null && candle.v > 0 ? round1((candle.v / maxVol) * VOL_H) : 0,
    candle,
  }));

  const linePath = buildLinePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = first && last ? `${linePath}L${last.x} ${BASE_Y}L${first.x} ${BASE_Y}Z` : "";
  const barW = Math.max(2, Math.min(8, round1(PLOT_W / Math.max(12, candles.length) - 1.5)));

  const yTicks = Array.from({ length: Y_TICKS }, (_, idx) => {
    const frac = idx / (Y_TICKS - 1);
    return {
      y: round1(PAD_TOP + frac * PLOT_H),
      value: maxVal - frac * span,
    };
  });

  const xCount = Math.min(X_TICKS, points.length);
  const xTicks = Array.from({ length: xCount }, (_, idx) => {
    const ptIdx = xCount <= 1 ? 0 : Math.round((idx / (xCount - 1)) * (points.length - 1));
    const pt = points[ptIdx] ?? first;
    return { x: pt ? pt.x : PAD_LEFT, t: pt ? pt.candle.t : 0 };
  });

  return { points, linePath, areaPath, min: minVal, max: maxVal, barW, yTicks, xTicks };
}

export function formatAxisValue(value: number, metric: ChartMetric): string {
  return metric === "mcap" ? formatCompact(value) : formatUsd(value);
}
