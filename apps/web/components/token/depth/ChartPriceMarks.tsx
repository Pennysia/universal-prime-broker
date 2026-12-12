"use client";

/**
 * Pure-SVG price series marks (`dots` 6px LED dot-matrix or `candles` OHLCV bars) for
 * `MultiRangeChartPlot`.
 */

import { type ChartGeometry, PAD_LEFT, PAD_TOP, PLOT_W, round1 } from "./chart-geometry";
import { buildPixelDotField, pixelDotOpacity, pixelDotWidth } from "./pixel-dots";
import type { ChartMode } from "./types";

export interface ChartPriceMarksProps {
  readonly mode: ChartMode;
  readonly geometry: ChartGeometry;
  readonly priceColor: string;
  readonly hasLineOverlays: boolean;
  readonly dotHeight: number;
}

export function ChartPriceMarks({
  mode,
  geometry,
  priceColor,
  hasLineOverlays,
  dotHeight,
}: ChartPriceMarksProps) {
  if (mode === "dots") {
    const dotField = buildPixelDotField(
      geometry.points,
      { x: PAD_LEFT, y: PAD_TOP, width: PLOT_W, height: dotHeight },
      6,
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
            />
          ) : null,
        )}
        {dotField.end !== null ? (
          <>
            <circle
              cx={dotField.end.x}
              cy={dotField.end.y}
              r={7}
              fill={priceColor}
              fillOpacity={0.22}
            />
            <circle cx={dotField.end.x} cy={dotField.end.y} r={3.2} fill={priceColor} />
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
