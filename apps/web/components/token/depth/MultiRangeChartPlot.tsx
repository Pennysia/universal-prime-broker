"use client";

/**
 * Pure-SVG chart canvas for `MultiRangeChart`:
 * - Dot-matrix mode (default): 6px-pitch 8-level LED dot field (`buildPixelDotField`).
 * - Candlestick mode: crisp OHLCV candles with wicks and subtle volume bars.
 * - Right-aligned Y-axis ticks + colored current-value pill, bottom X-axis timestamps, crosshair.
 */

import type { PointerEvent } from "react";
import {
  BASE_Y,
  buildCandleGeometry,
  type ChartGeometry,
  formatAxisValue,
  PAD_LEFT,
  PAD_TOP,
  PLOT_H,
  PLOT_W,
  round1,
  SVG_H,
  SVG_W,
  Y_AXIS_W,
} from "./chart-geometry";
import styles from "./Depth.module.css";
import { buildPixelDotField, pixelDotOpacity, pixelDotWidth } from "./pixel-dots";
import { type ChartMetric, type ChartMode, type ChartRange, formatAxisTime } from "./types";

export { buildCandleGeometry, type ChartGeometry };

export interface MultiRangeChartPlotProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly metric: ChartMetric;
  readonly mode: ChartMode;
  readonly geometry: ChartGeometry;
  readonly toneColor: string;
  readonly activeIdx: number | null;
  readonly onHoverIndex: (idx: number | null) => void;
}

export function MultiRangeChartPlot({
  symbol,
  range,
  metric,
  mode,
  geometry,
  toneColor,
  activeIdx,
  onHoverIndex,
}: MultiRangeChartPlotProps) {
  const total = geometry.points.length;
  const activePoint =
    activeIdx !== null
      ? (geometry.points[activeIdx] ?? null)
      : (geometry.points[total - 1] ?? null);

  const dotField =
    mode === "dots"
      ? buildPixelDotField(
          geometry.points,
          { x: PAD_LEFT, y: PAD_TOP, width: PLOT_W, height: PLOT_H },
          6,
        )
      : null;

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (total < 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * SVG_W;
    const clamped = Math.max(PAD_LEFT, Math.min(PAD_LEFT + PLOT_W, svgX));
    const idx = Math.round(((clamped - PAD_LEFT) / PLOT_W) * (total - 1));
    onHoverIndex(Math.max(0, Math.min(total - 1, idx)));
  };

  const pillY = activePoint
    ? Math.max(PAD_TOP + 10, Math.min(BASE_Y - 10, activePoint.y))
    : PAD_TOP + 10;
  const pillLabel = activePoint ? formatAxisValue(activePoint.candle.c, metric) : "—";

  return (
    <div className={styles["plotWrap"]}>
      <svg
        className={styles["chartSvg"]}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label={`${symbol} ${range} ${metric === "mcap" ? "market cap" : "price"} chart`}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => onHoverIndex(null)}
      >
        {geometry.yTicks.map((tick) => (
          <g key={tick.y}>
            <line
              x1={PAD_LEFT}
              y1={tick.y}
              x2={PAD_LEFT + PLOT_W}
              y2={tick.y}
              stroke="var(--border)"
              strokeOpacity={0.55}
              strokeWidth={1}
              strokeDasharray="2 4"
              vectorEffect="non-scaling-stroke"
            />
            <text x={SVG_W - 4} y={tick.y + 3.5} textAnchor="end" className={styles["axisLabel"]}>
              {formatAxisValue(tick.value, metric)}
            </text>
          </g>
        ))}

        {mode === "dots" && dotField !== null ? (
          <>
            {dotField.levels.map((d, lvl) =>
              d ? (
                <path
                  // Fixed 8-bucket LED depth slots.
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed depth buckets 0..7.
                  key={lvl}
                  d={d}
                  fill="none"
                  stroke={toneColor}
                  strokeWidth={pixelDotWidth(lvl)}
                  strokeOpacity={pixelDotOpacity(lvl)}
                  strokeLinecap="round"
                />
              ) : null,
            )}
            {dotField.end !== null ? (
              <>
                <circle
                  cx={dotField.end.x}
                  cy={dotField.end.y}
                  r={7}
                  fill={toneColor}
                  fillOpacity={0.22}
                />
                <circle cx={dotField.end.x} cy={dotField.end.y} r={3.2} fill={toneColor} />
              </>
            ) : null}
          </>
        ) : (
          <>
            {geometry.points.map((pt) =>
              pt.volH > 0 ? (
                <rect
                  key={`v-${pt.candle.t}`}
                  x={round1(pt.x - geometry.barW / 2)}
                  y={round1(BASE_Y - pt.volH)}
                  width={geometry.barW}
                  height={pt.volH}
                  fill="var(--border-strong)"
                  fillOpacity={0.35}
                />
              ) : null,
            )}
            {geometry.points.map((pt) => {
              const up = pt.candle.c >= pt.candle.o;
              const fill = up ? "var(--chart-up)" : "var(--chart-down)";
              const bodyTop = Math.min(pt.yOpen, pt.y);
              const bodyH = Math.max(1.5, Math.abs(pt.y - pt.yOpen));
              return (
                <g key={pt.candle.t}>
                  <line
                    x1={pt.x}
                    y1={pt.yHigh}
                    x2={pt.x}
                    y2={pt.yLow}
                    stroke={fill}
                    strokeWidth={1.2}
                  />
                  <rect
                    x={round1(pt.x - geometry.barW / 2)}
                    y={round1(bodyTop)}
                    width={geometry.barW}
                    height={round1(bodyH)}
                    rx={1}
                    fill={fill}
                  />
                </g>
              );
            })}
          </>
        )}

        {activeIdx !== null && activePoint !== null ? (
          <>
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
            <line
              x1={PAD_LEFT}
              y1={activePoint.y}
              x2={PAD_LEFT + PLOT_W}
              y2={activePoint.y}
              stroke="var(--chart-cursor)"
              strokeWidth={1}
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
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

        {activePoint !== null ? (
          <g>
            <rect
              x={PAD_LEFT + PLOT_W + 6}
              y={round1(pillY - 10)}
              width={Y_AXIS_W - 8}
              height={20}
              rx={5}
              fill={toneColor}
            />
            <text
              x={PAD_LEFT + PLOT_W + 6 + (Y_AXIS_W - 8) / 2}
              y={round1(pillY + 3.5)}
              textAnchor="middle"
              className={styles["pricePillText"]}
            >
              {pillLabel}
            </text>
          </g>
        ) : null}

        {geometry.xTicks.map((tick, idx) => (
          <text
            key={`${tick.t}-${tick.x}`}
            x={tick.x}
            y={SVG_H - 8}
            textAnchor={idx === 0 ? "start" : idx === geometry.xTicks.length - 1 ? "end" : "middle"}
            className={styles["axisLabel"]}
          >
            {formatAxisTime(tick.t, range)}
          </text>
        ))}
      </svg>
    </div>
  );
}
