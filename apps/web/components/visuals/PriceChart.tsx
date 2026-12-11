"use client";

/**
 * Interactive pure-SVG price chart for token detail pages: supports 1D (25 hourly points) and 7D
 * range switching, pointer scrubbing with vertical cursor + active halo, smooth area fill, and an
 * honest empty state when sparkline data is unavailable.
 */

import { type PointerEvent, useState } from "react";
import { formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { ChangeBadge } from "./Change";
import styles from "./PriceChart.module.css";

export type ChartRange = "1D" | "7D";

const RANGES: readonly ChartRange[] = ["1D", "7D"];
const SVG_W = 640;
const SVG_H = 240;
const PAD_TOP = 24;
const PAD_BOTTOM = 26;
const PAD_X = 8;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;
const BASE_Y = PAD_TOP + PLOT_H;

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Slices a 7-day hourly sparkline to the selected range (`1D` = last 25 points, `7D` = all). */
export function sliceChartRange(
  sparkline7d: readonly number[] | null | undefined,
  range: ChartRange,
): readonly number[] | null {
  if (!sparkline7d || sparkline7d.length < 2) return null;
  if (range === "1D") return sparkline7d.length >= 25 ? sparkline7d.slice(-25) : sparkline7d;
  return sparkline7d;
}

/** Formats an offset in hours back from the latest sample (`Now`, `14h ago`, `3d ago`). */
export function formatRelativeHours(hoursAgo: number): string {
  const rounded = Math.max(0, Math.round(hoursAgo));
  if (rounded === 0) return "Now";
  if (rounded < 24) return `${rounded}h ago`;
  const days = Math.floor(rounded / 24);
  const rem = rounded % 24;
  return rem === 0 ? `${days}d ago` : `${days}d ${rem}h ago`;
}

export interface ChartPoint {
  readonly x: number;
  readonly y: number;
  readonly value: number;
}

export interface PriceChartGeometry {
  readonly points: readonly ChartPoint[];
  readonly linePath: string;
  readonly areaPath: string;
  readonly min: number;
  readonly max: number;
}

function buildSmoothPath(points: readonly ChartPoint[]): string {
  const first = points[0];
  if (!first) return "";
  if (points.length === 2) {
    const second = points[1] ?? first;
    return `M${first.x} ${first.y}L${second.x} ${second.y}`;
  }
  let path = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const cur = points[i] ?? first;
    const next = points[i + 1] ?? cur;
    path += `Q${cur.x} ${cur.y} ${round1((cur.x + next.x) / 2)} ${round1((cur.y + next.y) / 2)}`;
  }
  const last = points[points.length - 1] ?? first;
  return `${path}L${last.x} ${last.y}`;
}

/** Projects a price series into SVG coordinates and smooth line/area paths. */
export function buildPriceChartGeometry(values: readonly number[]): PriceChartGeometry {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const lastIdx = Math.max(1, values.length - 1);

  const points: ChartPoint[] = values.map((value, i) => ({
    x: round1(PAD_X + (i / lastIdx) * PLOT_W),
    y:
      span === 0
        ? round1(PAD_TOP + PLOT_H / 2)
        : round1(PAD_TOP + (1 - (value - min) / span) * PLOT_H),
    value,
  }));

  const linePath = buildSmoothPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = first && last ? `${linePath}L${last.x} ${BASE_Y}L${first.x} ${BASE_Y}Z` : "";
  return { points, linePath, areaPath, min, max };
}

export interface PriceChartProps {
  readonly symbol: string;
  readonly sparkline7d: readonly number[] | null | undefined;
  readonly currentPriceUsd?: number | null;
  readonly change24hPct?: number | null;
  readonly change7dPct?: number | null;
  readonly defaultRange?: ChartRange;
  readonly className?: string;
}

export function PriceChart({
  symbol,
  sparkline7d,
  currentPriceUsd = null,
  change24hPct = null,
  change7dPct = null,
  defaultRange = "1D",
  className,
}: PriceChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const series = sliceChartRange(sparkline7d, range);

  if (!series) {
    const fallbackChange = range === "1D" ? change24hPct : change7dPct;
    return (
      <section className={cx(styles["card"], className)} aria-label={`${symbol} price chart`}>
        {currentPriceUsd !== null ? (
          <div className={styles["header"]}>
            <div className={styles["readout"]}>
              <data className={styles["price"]} value={currentPriceUsd}>
                {formatUsd(currentPriceUsd)}
              </data>
              <div className={styles["meta"]}>
                <ChangeBadge value={fallbackChange} variant="pill" period={range} />
                <span className={styles["time"]}>Now</span>
              </div>
            </div>
          </div>
        ) : null}
        <div className={styles["emptyPlot"]} role="status">
          Chart data unavailable
        </div>
      </section>
    );
  }

  const geometry = buildPriceChartGeometry(series);
  const firstVal = series[0] ?? 0;
  const lastVal = series[series.length - 1] ?? firstVal;
  const activeIdx = hoverIdx !== null && hoverIdx < series.length ? hoverIdx : null;
  const activePoint =
    activeIdx !== null ? geometry.points[activeIdx] : geometry.points[geometry.points.length - 1];

  const seriesChange = firstVal > 0 ? ((lastVal - firstVal) / firstVal) * 100 : null;
  const hoverChange =
    activeIdx !== null && firstVal > 0
      ? (((series[activeIdx] ?? firstVal) - firstVal) / firstVal) * 100
      : null;

  const displayPrice =
    activeIdx !== null ? (series[activeIdx] ?? lastVal) : (currentPriceUsd ?? lastVal);
  const displayChange =
    activeIdx !== null
      ? hoverChange
      : ((range === "1D" ? change24hPct : change7dPct) ?? seriesChange);
  const timeLabel = activeIdx !== null ? formatRelativeHours(series.length - 1 - activeIdx) : "Now";
  const color =
    (displayChange ?? lastVal - firstVal) >= 0 ? "var(--chart-up)" : "var(--chart-down)";

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * SVG_W;
    const clamped = Math.max(PAD_X, Math.min(SVG_W - PAD_X, svgX));
    const idx = Math.round(((clamped - PAD_X) / PLOT_W) * (series.length - 1));
    setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
  };

  return (
    <section className={cx(styles["card"], className)} aria-label={`${symbol} price chart`}>
      <div className={styles["header"]}>
        <div className={styles["readout"]}>
          <data className={styles["price"]} value={displayPrice}>
            {formatUsd(displayPrice)}
          </data>
          <div className={styles["meta"]}>
            <ChangeBadge value={displayChange} variant="pill" period={range} />
            <span className={styles["time"]}>{timeLabel}</span>
          </div>
        </div>
        <div className={styles["tabs"]} role="tablist" aria-label="Chart range">
          {RANGES.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={range === option}
              className={cx(styles["tab"], range === option && styles["tabActive"])}
              onClick={() => {
                setRange(option);
                setHoverIdx(null);
              }}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className={styles["plotWrap"]}>
        <svg
          className={styles["svg"]}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label={`${symbol} ${range} price history`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverIdx(null)}
        >
          {[PAD_TOP, BASE_Y].map((y) => (
            <line
              key={y}
              x1={PAD_X}
              y1={y}
              x2={SVG_W - PAD_X}
              y2={y}
              stroke="var(--border)"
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
          <path d={geometry.areaPath} fill={color} fillOpacity={0.12} stroke="none" />
          <path
            d={geometry.linePath}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          {activeIdx !== null && activePoint ? (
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
          {activePoint ? (
            <>
              <circle cx={activePoint.x} cy={activePoint.y} r={8} fill={color} fillOpacity={0.2} />
              <circle
                cx={activePoint.x}
                cy={activePoint.y}
                r={4}
                fill={color}
                stroke="var(--raised)"
                strokeWidth={2}
              />
            </>
          ) : null}
        </svg>
      </div>
    </section>
  );
}
