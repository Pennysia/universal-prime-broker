/**
 * Pure SVG coordinate projection, tick generation, and multi-series overlay geometry
 * (directional volume bars + independent-scale dotted lines) for `MultiRangeChartPlot`.
 */

import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import {
  alignSeries,
  barDirection,
  barsInView,
  enoughToDraw,
  liftDomain,
  OVERLAYS,
  type OverlayId,
  overlayDomain,
  overlayPointsOf,
  SERIES_SLACK_MS,
  VOLUME_HEIGHT,
  VOLUME_LIFT,
} from "./chart-overlays";
import { bucketVolumeBars, volumeBarHeight, volumeBarSlot } from "./chart-volume";
import type { CandlePoint, ChartMetric, ChartOverlays, ChartRange, SeriesPoint } from "./types";

export const SVG_W = 720;
export const SVG_H = 264;
export const PAD_LEFT = 6;
export const Y_AXIS_W = 78;
export const PAD_TOP = 16;
export const PAD_BOTTOM = 28;
export const PLOT_W = SVG_W - PAD_LEFT - Y_AXIS_W;
export const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;
export const BASE_Y = PAD_TOP + PLOT_H;
export const VOL_FLOOR_Y = BASE_Y - 3;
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
  readonly domLo: number;
  readonly domHi: number;
  readonly tStart: number;
  readonly tEnd: number;
  readonly barW: number;
  readonly yTicks: readonly { readonly y: number; readonly value: number }[];
  readonly xTicks: readonly { readonly x: number; readonly t: number }[];
}

export interface PlottedVolumeBar {
  readonly key: string;
  readonly t0: number;
  readonly t1: number;
  readonly x: number;
  readonly width: number;
  readonly y: number;
  readonly height: number;
  readonly dir: "up" | "down" | null;
  readonly v: number;
}

export interface PlottedOverlayLine {
  readonly id: OverlayId;
  readonly label: string;
  readonly color: string;
  readonly path: string;
  readonly values: readonly (number | null)[];
  readonly ys: readonly (number | null)[];
}

export interface OverlayGeometry {
  readonly volumeBars: readonly PlottedVolumeBar[];
  readonly lines: readonly PlottedOverlayLine[];
  readonly notes: Readonly<Partial<Record<OverlayId, string>>>;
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

function buildSegmentedPath(
  xs: readonly number[],
  ys: readonly (number | null)[],
  step: boolean,
): string {
  let d = "";
  let open = false;
  let prevY: number | null = null;
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === null || y === undefined) {
      open = false;
      prevY = null;
      continue;
    }
    if (!open) {
      d += `M${x} ${y}`;
      open = true;
    } else if (step && prevY !== null && prevY !== y) {
      d += `L${x} ${prevY}L${x} ${y}`;
    } else {
      d += `L${x} ${y}`;
    }
    prevY = y;
  }
  return d;
}

export function buildCandleGeometry(
  candles: readonly CandlePoint[],
  useHighLow = false,
  lift = 0,
): ChartGeometry {
  const minRaw = Math.min(...candles.map((c) => (useHighLow ? c.l : c.c)));
  const maxRaw = Math.max(...candles.map((c) => (useHighLow ? c.h : c.c)));
  const rawSpan = maxRaw - minRaw;
  const pad = rawSpan > 0 ? rawSpan * 0.04 : Math.max(Math.abs(maxRaw) * 0.01, 1e-6);
  const baseDomain: [number, number] = [minRaw - pad, maxRaw + pad];
  const [domLo, domHi] = lift > 0 ? liftDomain(baseDomain, lift) : baseDomain;
  const domSpan = domHi - domLo;

  const tStart = candles[0]?.t ?? 0;
  const tEnd = candles[candles.length - 1]?.t ?? tStart;
  const tSpan = tEnd - tStart;
  const lastIdx = Math.max(1, candles.length - 1);

  const toX = (t: number, idx: number): number =>
    tSpan > 0
      ? round1(PAD_LEFT + ((t - tStart) / tSpan) * PLOT_W)
      : round1(PAD_LEFT + (idx / lastIdx) * PLOT_W);
  const toY = (v: number): number =>
    domSpan === 0
      ? round1(PAD_TOP + PLOT_H / 2)
      : round1(PAD_TOP + (1 - (v - domLo) / domSpan) * PLOT_H);

  const points: PlottedCandle[] = candles.map((candle, i) => ({
    x: toX(candle.t, i),
    y: toY(candle.c),
    yOpen: toY(candle.o),
    yHigh: toY(candle.h),
    yLow: toY(candle.l),
    volH: 0,
    candle,
  }));

  const linePath = buildLinePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = first && last ? `${linePath}L${last.x} ${BASE_Y}L${first.x} ${BASE_Y}Z` : "";
  const barW = Math.max(2, Math.min(8, round1(PLOT_W / Math.max(12, candles.length) - 1.5)));

  const tickZoneH = lift > 0 ? PLOT_H * (1 - lift) : PLOT_H;
  const yTicks = Array.from({ length: Y_TICKS }, (_, idx) => {
    const frac = idx / (Y_TICKS - 1);
    return {
      y: round1(PAD_TOP + frac * tickZoneH),
      value: maxRaw - frac * rawSpan,
    };
  });

  const xCount = Math.min(X_TICKS, points.length);
  const xTicks = Array.from({ length: xCount }, (_, idx) => {
    const ptIdx = xCount <= 1 ? 0 : Math.round((idx / (xCount - 1)) * (points.length - 1));
    const pt = points[ptIdx] ?? first;
    return { x: pt ? pt.x : PAD_LEFT, t: pt ? pt.candle.t : 0 };
  });

  return {
    points,
    linePath,
    areaPath,
    min: minRaw,
    max: maxRaw,
    domLo,
    domHi,
    tStart,
    tEnd,
    barW,
    yTicks,
    xTicks,
  };
}

/** Projects active volume bars and independent-scale dotted overlay lines onto `geometry`. */
export function buildOverlayGeometry(
  geometry: ChartGeometry,
  range: ChartRange,
  activeIds: readonly OverlayId[],
  overlays: ChartOverlays | undefined,
  fallbackMarketCap?: readonly SeriesPoint[],
): OverlayGeometry {
  const times = geometry.points.map((pt) => pt.candle.t);
  const xs = geometry.points.map((pt) => pt.x);
  const rows = geometry.points.map((pt) => ({ t: pt.candle.t, c: pt.candle.c }));
  const tSpan = geometry.tEnd - geometry.tStart;
  const notes: Partial<Record<OverlayId, string>> = {};
  const volumeBars: PlottedVolumeBar[] = [];

  const volumeOn = activeIds.includes("volume");
  if (volumeOn) {
    const volPts = overlayPointsOf(overlays, "volume");
    const periodMs = overlays?.volumePeriodMs ?? null;
    if (volPts.length >= 2 && periodMs !== null && periodMs > 0 && tSpan > 0) {
      const rawBars = barsInView(volPts, periodMs, geometry.tStart, geometry.tEnd);
      const plan = bucketVolumeBars(
        rawBars,
        geometry.tStart,
        geometry.tEnd,
        periodMs,
        overlays?.volumeSource,
      );
      const sortedPos = plan.bars.map((b) => b.v).sort((a, b) => a - b);
      const bandH = PLOT_H * VOLUME_HEIGHT;
      if (sortedPos.length > 0) {
        for (const bar of plan.bars) {
          const slotX0 = PAD_LEFT + ((bar.t0 - geometry.tStart) / tSpan) * PLOT_W;
          const slotX1 = PAD_LEFT + ((bar.t1 - geometry.tStart) / tSpan) * PLOT_W;
          const { x, width } = volumeBarSlot(slotX0, slotX1, PAD_LEFT, PLOT_W);
          const height = volumeBarHeight(bar.v, sortedPos, bandH, plan.rollingSubDay);
          if (height <= 0) continue;
          volumeBars.push({
            key: `${bar.t0}-${bar.t1}`,
            t0: bar.t0,
            t1: bar.t1,
            x,
            width,
            y: round1(VOL_FLOOR_Y - height),
            height,
            dir: barDirection(rows, bar.t0, bar.t1),
            v: bar.v,
          });
        }
      }
    }
    if (volumeBars.length === 0) notes.volume = "No volume data for this range";
  }

  const lift = volumeBars.length > 0 ? VOLUME_LIFT : 0;
  const slackMs = SERIES_SLACK_MS[range];
  const lines: PlottedOverlayLine[] = [];

  for (const def of OVERLAYS) {
    if (def.mark !== "line" || !activeIds.includes(def.id)) continue;
    const pts = overlayPointsOf(overlays, def.id, fallbackMarketCap);
    if (pts.length < 2) {
      notes[def.id] = "Not enough history for this range";
      continue;
    }
    const step = def.id === "supply";
    const aligned = alignSeries(times, pts, slackMs, { step });
    if (!enoughToDraw(times, aligned)) {
      notes[def.id] = "Not enough history for this range";
      continue;
    }
    const baseDom = overlayDomain(aligned);
    if (baseDom === null) {
      notes[def.id] = "Not enough history for this range";
      continue;
    }
    const [lo, hi] = lift > 0 ? liftDomain(baseDom, lift) : baseDom;
    const span = hi - lo;
    const ys = aligned.map((val) =>
      val === null ? null : round1(PAD_TOP + (1 - (val - lo) / span) * PLOT_H),
    );
    const path = buildSegmentedPath(xs, ys, step);
    if (path.length === 0) {
      notes[def.id] = "Not enough history for this range";
      continue;
    }
    lines.push({ id: def.id, label: def.label, color: def.color, path, values: aligned, ys });
  }

  return { volumeBars, lines, notes };
}

export function formatAxisValue(value: number, metric: ChartMetric = "price"): string {
  return metric === "mcap" ? formatCompact(value) : formatUsd(value);
}
