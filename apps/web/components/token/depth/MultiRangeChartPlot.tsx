"use client";

/**
 * Pure-SVG geometry and interactive canvas for `MultiRangeChart`: smooth close line,
 * translucent area fill, volume bars, High/Low dashed bounds, and pointer scrubbing crosshair.
 */

import { type PointerEvent, useId } from "react";
import { formatUsd } from "../../../lib/market/catalog";
import styles from "./Depth.module.css";
import type { CandlePoint, ChartRange } from "./types";

const SVG_W = 640;
const SVG_H = 240;
const PAD_TOP = 22;
const PAD_BOTTOM = 24;
const PAD_X = 2;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;
const MID_Y = Math.round((PAD_TOP + PLOT_H / 2) * 10) / 10;
const BASE_Y = PAD_TOP + PLOT_H;
const VOL_H = 30;

const round1 = (value: number) => Math.round(value * 10) / 10;

export interface PlottedCandle {
  readonly x: number;
  readonly y: number;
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
}

function buildSmoothPath(points: readonly PlottedCandle[]): string {
  const first = points[0];
  if (!first) return "";
  if (points.length === 2) {
    const second = points[1] ?? first;
    return `M${first.x} ${first.y}L${second.x} ${second.y}`;
  }
  let path = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const cur = points[i] ?? first;
    const next = points[i + 1] ?? cur;
    path += `Q${cur.x} ${cur.y} ${round1((cur.x + next.x) / 2)} ${round1((cur.y + next.y) / 2)}`;
  }
  const last = points[points.length - 1] ?? first;
  return `${path}L${last.x} ${last.y}`;
}

export function buildCandleGeometry(candles: readonly CandlePoint[]): ChartGeometry {
  const closes = candles.map((c) => c.c);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min;
  const maxVol = candles.reduce((acc, c) => (c.v !== null && c.v > acc ? c.v : acc), 0);
  const lastIdx = Math.max(1, candles.length - 1);

  const points: PlottedCandle[] = candles.map((candle, i) => ({
    x: round1(PAD_X + (i / lastIdx) * PLOT_W),
    y:
      span === 0
        ? round1(PAD_TOP + PLOT_H / 2)
        : round1(PAD_TOP + (1 - (candle.c - min) / span) * PLOT_H),
    volH: maxVol > 0 && candle.v !== null && candle.v > 0 ? round1((candle.v / maxVol) * VOL_H) : 0,
    candle,
  }));

  const linePath = buildSmoothPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = first && last ? `${linePath}L${last.x} ${BASE_Y}L${first.x} ${BASE_Y}Z` : "";
  const barW = Math.max(1.5, Math.min(6, round1(PLOT_W / Math.max(12, candles.length) - 1)));
  return { points, linePath, areaPath, min, max, barW };
}

export interface MultiRangeChartPlotProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly geometry: ChartGeometry;
  readonly toneColor: string;
  readonly activeIdx: number | null;
  readonly onHoverIndex: (idx: number | null) => void;
}

export function MultiRangeChartPlot({
  symbol,
  range,
  geometry,
  toneColor,
  activeIdx,
  onHoverIndex,
}: MultiRangeChartPlotProps) {
  const gradId = useId();
  const total = geometry.points.length;
  const activePoint =
    activeIdx !== null
      ? (geometry.points[activeIdx] ?? null)
      : (geometry.points[total - 1] ?? null);

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (total < 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * SVG_W;
    const clamped = Math.max(PAD_X, Math.min(SVG_W - PAD_X, svgX));
    const idx = Math.round(((clamped - PAD_X) / PLOT_W) * (total - 1));
    onHoverIndex(Math.max(0, Math.min(total - 1, idx)));
  };

  return (
    <div className={styles["plotWrap"]}>
      <svg
        className={styles["chartSvg"]}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label={`${symbol} ${range} price chart`}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => onHoverIndex(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={toneColor} stopOpacity={0.18} />
            <stop offset="100%" stopColor={toneColor} stopOpacity={0} />
          </linearGradient>
        </defs>
        {[PAD_TOP, MID_Y, BASE_Y].map((y) => (
          <line
            key={y}
            x1={PAD_X}
            y1={y}
            x2={SVG_W - PAD_X}
            y2={y}
            stroke="var(--border)"
            strokeOpacity={0.85}
            strokeWidth={1}
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <text x={SVG_W - PAD_X} y={14} textAnchor="end" className={styles["axisLabel"]}>
          High {formatUsd(geometry.max)}
        </text>
        <text x={SVG_W - PAD_X} y={SVG_H - 6} textAnchor="end" className={styles["axisLabel"]}>
          Low {formatUsd(geometry.min)}
        </text>
        {geometry.points.map((pt) =>
          pt.volH > 0 ? (
            <rect
              key={pt.candle.t}
              x={round1(pt.x - geometry.barW / 2)}
              y={round1(BASE_Y - pt.volH)}
              width={geometry.barW}
              height={pt.volH}
              fill="var(--border-strong)"
              fillOpacity={0.4}
            />
          ) : null,
        )}
        <path d={geometry.areaPath} fill={`url(#${gradId})`} stroke="none" />
        <path
          d={geometry.linePath}
          fill="none"
          stroke={toneColor}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {activeIdx !== null && activePoint !== null ? (
          <line
            x1={activePoint.x}
            y1={PAD_TOP}
            x2={activePoint.x}
            y2={BASE_Y}
            stroke="var(--chart-cursor)"
            strokeWidth={1}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {activePoint !== null ? (
          <>
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={8}
              fill={toneColor}
              fillOpacity={0.2}
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={4}
              fill={toneColor}
              stroke="var(--raised)"
              strokeWidth={2}
            />
          </>
        ) : null}
      </svg>
    </div>
  );
}
