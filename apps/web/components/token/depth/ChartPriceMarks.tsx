"use client";

/**
 * Pure-SVG price series marks (`dots` 6px LED dot-matrix or `candles` OHLCV bars) for
 * `MultiRangeChartPlot`.
 */

import { DOT_CORE_WIDTH, DOT_HALO_WIDTH, DOT_PITCH_X, DOT_PITCH_Y } from "../../visuals/DotSpark";
import { type ChartGeometry, PAD_LEFT, PAD_TOP, PLOT_W, round1, Y_AXIS_W } from "./chart-geometry";
import styles from "./Depth.module.css";
import { buildPixelDotField, pixelDotOpacity, pixelDotWidth } from "./pixel-dots";
import type { ChartMode } from "./types";

const DEFAULT_SVG_SCALE = 960 / 720;

export interface ChartPriceMarksProps {
  readonly mode: ChartMode;
  readonly geometry: ChartGeometry;
  readonly priceColor: string;
  readonly hasLineOverlays: boolean;
  readonly dotHeight: number;
  /** CSS-px / viewBox-unit scale ratio so screen dot density matches All Markets TokenCard. */
  readonly svgScale?: number;
}

export function ChartPriceMarks({
  mode,
  geometry,
  priceColor,
  hasLineOverlays,
  dotHeight,
  svgScale = DEFAULT_SVG_SCALE,
}: ChartPriceMarksProps) {
  if (mode === "dots") {
    const safeScale = Math.max(0.4, svgScale);
    const dotField = buildPixelDotField(
      geometry.points,
      { x: PAD_LEFT, y: PAD_TOP, width: PLOT_W, height: dotHeight },
      DOT_PITCH_X / safeScale,
      DOT_PITCH_Y / safeScale,
    );
    return (
      <g opacity={hasLineOverlays ? 0.55 : 1}>
        {dotField.levels.map((d, lvl) =>
          d ? (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed 8 LED depth buckets 0..7.
              key={lvl}
              d={d}
              fill="none"
              stroke={priceColor}
              strokeWidth={pixelDotWidth(lvl)}
              strokeOpacity={pixelDotOpacity(lvl)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null,
        )}
        {dotField.end !== null ? (
          <>
            <path
              d={`M${dotField.end.x.toFixed(1)} ${dotField.end.y.toFixed(1)}h0`}
              fill="none"
              stroke={priceColor}
              strokeWidth={DOT_HALO_WIDTH}
              strokeOpacity={0.22}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={`M${dotField.end.x.toFixed(1)} ${dotField.end.y.toFixed(1)}h0`}
              fill="none"
              stroke={priceColor}
              strokeWidth={DOT_CORE_WIDTH}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        ) : null}
      </g>
    );
  }

  return (
    <g>
      {geometry.points.map((pt) => {
        const fill = pt.candle.c >= pt.candle.o ? "var(--chart-up)" : "var(--chart-down)";
        return (
          <g key={pt.candle.t}>
            <line x1={pt.x} y1={pt.yHigh} x2={pt.x} y2={pt.yLow} stroke={fill} strokeWidth={1.2} />
            <rect
              x={round1(pt.x - geometry.barW / 2)}
              y={round1(Math.min(pt.yOpen, pt.y))}
              width={geometry.barW}
              height={round1(Math.max(1.5, Math.abs(pt.y - pt.yOpen)))}
              rx={1}
              fill={fill}
            />
          </g>
        );
      })}
    </g>
  );
}

export function ChartPricePill({
  pillY,
  priceColor,
  label,
}: {
  readonly pillY: number;
  readonly priceColor: string;
  readonly label: string;
}) {
  return (
    <g>
      <rect
        x={PAD_LEFT + PLOT_W + 6}
        y={round1(pillY - 10)}
        width={Y_AXIS_W - 8}
        height={20}
        rx={5}
        fill={priceColor}
      />
      <text
        x={PAD_LEFT + PLOT_W + 6 + (Y_AXIS_W - 8) / 2}
        y={round1(pillY + 3.5)}
        textAnchor="middle"
        className={styles["pricePillText"]}
      >
        {label}
      </text>
    </g>
  );
}
