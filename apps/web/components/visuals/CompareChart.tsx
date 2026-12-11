"use client";

/**
 * Pure-SVG multi-series 7-day comparison chart: rebases each token to 100 at the start of the
 * shared window, plots up to 5 series with chart palette tokens (`--chart-s1`..`--chart-s5`),
 * draws a dashed 100 baseline, and updates each token's return live on pointer hover.
 */

import { type PointerEvent, useState } from "react";
import { formatPct } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./CompareChart.module.css";
import { formatRelativeHours } from "./PriceChart";

const SERIES_COLORS = [
  "var(--chart-s1)",
  "var(--chart-s2)",
  "var(--chart-s3)",
  "var(--chart-s4)",
  "var(--chart-s5)",
] as const;

const SWATCH_KEYS = ["swatch0", "swatch1", "swatch2", "swatch3", "swatch4"] as const;

const SVG_W = 640;
const SVG_H = 240;
const PAD_TOP = 22;
const PAD_BOTTOM = 24;
const PAD_X = 8;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface CompareSeriesInput {
  readonly symbol: string;
  readonly name?: string;
  readonly sparkline7d: readonly number[] | null | undefined;
}

export interface NormalizedSeries {
  readonly symbol: string;
  readonly color: string;
  readonly swatchKey: (typeof SWATCH_KEYS)[number];
  readonly rebased: readonly number[];
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly path: string;
}

export interface CompareGeometry {
  readonly series: readonly NormalizedSeries[];
  readonly length: number;
  readonly min: number;
  readonly max: number;
  readonly baselineY: number;
}

/** Aligns valid series to a common suffix, rebases each to 100, and projects SVG paths. */
export function normalizeCompareSeries(
  inputs: readonly CompareSeriesInput[],
): CompareGeometry | null {
  const valid = inputs
    .filter(
      (item): item is CompareSeriesInput & { readonly sparkline7d: readonly number[] } =>
        Array.isArray(item.sparkline7d) && item.sparkline7d.length >= 2,
    )
    .slice(0, SERIES_COLORS.length);

  if (valid.length === 0) return null;

  const length = Math.min(...valid.map((item) => item.sparkline7d.length));
  const aligned: { readonly symbol: string; readonly rebased: readonly number[] }[] = [];

  for (const item of valid) {
    const slice = item.sparkline7d.slice(-length);
    const start = slice[0] ?? 0;
    if (!Number.isFinite(start) || start <= 0) continue;
    aligned.push({
      symbol: item.symbol,
      rebased: slice.map((v) => (v / start) * 100),
    });
  }

  if (aligned.length === 0) return null;

  let min = 100;
  let max = 100;
  for (const item of aligned) {
    for (const value of item.rebased) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (max === min) {
    min = 95;
    max = 105;
  }

  const span = max - min;
  const lastIdx = Math.max(1, length - 1);
  const yOf = (value: number) => round1(PAD_TOP + (1 - (value - min) / span) * PLOT_H);
  const baselineY = yOf(100);

  const series: NormalizedSeries[] = aligned.map((item, sIdx) => {
    const points = item.rebased.map((value, i) => ({
      x: round1(PAD_X + (i / lastIdx) * PLOT_W),
      y: yOf(value),
    }));
    const path = points.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x} ${pt.y}`).join("");
    return {
      symbol: item.symbol,
      color: SERIES_COLORS[sIdx] ?? "var(--chart-s1)",
      swatchKey: SWATCH_KEYS[sIdx] ?? "swatch0",
      rebased: item.rebased,
      points,
      path,
    };
  });

  return { series, length, min, max, baselineY };
}

export interface CompareChartProps {
  readonly series: readonly CompareSeriesInput[];
  readonly className?: string;
}

export function CompareChart({ series, className }: CompareChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const geometry = normalizeCompareSeries(series);

  if (!geometry) {
    return (
      <section className={cx(styles["card"], className)} aria-label="7-day performance comparison">
        <div className={styles["emptyPlot"]} role="status">
          Comparison data unavailable
        </div>
      </section>
    );
  }

  const activeIdx =
    hoverIdx !== null && hoverIdx < geometry.length ? hoverIdx : geometry.length - 1;
  const timeLabel = hoverIdx !== null ? formatRelativeHours(geometry.length - 1 - activeIdx) : "7D";
  const cursorX = geometry.series[0]?.points[activeIdx]?.x ?? PAD_X;
  const baseY = PAD_TOP + PLOT_H;

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    const svgX = ratio * SVG_W;
    const clamped = Math.max(PAD_X, Math.min(SVG_W - PAD_X, svgX));
    const idx = Math.round(((clamped - PAD_X) / PLOT_W) * (geometry.length - 1));
    setHoverIdx(Math.max(0, Math.min(geometry.length - 1, idx)));
  };

  return (
    <section className={cx(styles["card"], className)} aria-label="7-day performance comparison">
      <div className={styles["header"]}>
        <ul className={styles["legend"]}>
          {geometry.series.map((item) => {
            const ret = (item.rebased[activeIdx] ?? 100) - 100;
            const tone =
              Math.round(ret * 100) === 0 ? "returnFlat" : ret > 0 ? "returnUp" : "returnDown";
            return (
              <li key={item.symbol} className={styles["legendItem"]}>
                <span className={cx(styles["swatch"], styles[item.swatchKey])} aria-hidden="true" />
                <span className={styles["symbol"]}>{item.symbol}</span>
                <data className={cx(styles["return"], styles[tone])} value={ret}>
                  {formatPct(ret)}
                </data>
              </li>
            );
          })}
        </ul>
        <span className={styles["time"]}>{timeLabel}</span>
      </div>

      <svg
        className={styles["svg"]}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label={`7-day normalized comparison of ${geometry.series.map((s) => s.symbol).join(", ")}`}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverIdx(null)}
      >
        <line
          x1={PAD_X}
          y1={geometry.baselineY}
          x2={SVG_W - PAD_X}
          y2={geometry.baselineY}
          stroke="var(--chart-axis)"
          strokeWidth={1}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
        <text x={SVG_W - PAD_X} y={14} textAnchor="end" className={styles["axisLabel"]}>
          {formatPct(geometry.max - 100)}
        </text>
        <text
          x={PAD_X}
          y={Math.max(14, geometry.baselineY - 5)}
          textAnchor="start"
          className={styles["axisLabel"]}
        >
          100 (0%)
        </text>
        <text x={SVG_W - PAD_X} y={SVG_H - 6} textAnchor="end" className={styles["axisLabel"]}>
          {formatPct(geometry.min - 100)}
        </text>

        {geometry.series.map((item) => (
          <path
            key={item.symbol}
            d={item.path}
            fill="none"
            stroke={item.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {hoverIdx !== null ? (
          <line
            x1={cursorX}
            y1={PAD_TOP}
            x2={cursorX}
            y2={baseY}
            stroke="var(--chart-cursor)"
            strokeWidth={1}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}

        {geometry.series.map((item) => {
          const pt = item.points[activeIdx];
          if (!pt) return null;
          return (
            <circle
              key={item.symbol}
              cx={pt.x}
              cy={pt.y}
              r={hoverIdx !== null ? 4 : 3}
              fill={item.color}
              stroke="var(--raised)"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
    </section>
  );
}
