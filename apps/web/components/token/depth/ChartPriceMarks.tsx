"use client";

/**
 * Pure-SVG 6px LED dot-matrix price marks and live right-axis price pill for `MultiRangeChartPlot`.
 */

import { DOT_CORE_WIDTH, DOT_HALO_WIDTH, DOT_PITCH_X, DOT_PITCH_Y } from "../../visuals/DotSpark";
import { type ChartGeometry, PAD_LEFT, PAD_TOP, PLOT_W, round1, Y_AXIS_W } from "./chart-geometry";
import styles from "./Depth.module.css";
import { buildPixelDotField, pixelDotOpacity, pixelDotWidth } from "./pixel-dots";

const DEFAULT_SVG_SCALE = 960 / 720;

export interface ChartPriceMarksProps {
  readonly geometry: ChartGeometry;
  readonly priceColor: string;
  readonly hasLineOverlays: boolean;
  readonly dotHeight: number;
  /** CSS-px / viewBox-unit scale ratio so screen dot density matches All Markets TokenCard. */
  readonly svgScale?: number;
}

export function ChartPriceMarks({
  geometry,
  priceColor,
  hasLineOverlays,
  dotHeight,
  svgScale = DEFAULT_SVG_SCALE,
}: ChartPriceMarksProps) {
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
