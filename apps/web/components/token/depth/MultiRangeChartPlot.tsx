"use client";

/**
 * Pure-SVG unified multi-series chart canvas: LED dot-matrix price series, bottom directional
 * volume bars, dotted overlay lines, crosshair + snapped hover dots, and `<ChartHoverBubble />`.
 */

import { type PointerEvent, useRef } from "react";
import { useMeasuredWidth } from "../../visuals/ResponsiveDotSpark";
import { ChartEventSvgPins } from "./ChartEventMarkers";
import { buildHoverRows, ChartHoverBubble, nearestPointIndex } from "./ChartHoverBubble";
import { ChartPriceMarks, ChartPricePill } from "./ChartPriceMarks";
import { ChartSmartMoneyLine } from "./ChartSmartMoneyLine";
import type { ChartEventCluster } from "./chart-events";
import {
  BASE_Y,
  buildCandleGeometry,
  type ChartGeometry,
  formatAxisValue,
  type OverlayGeometry,
  PAD_LEFT,
  PAD_TOP,
  PLOT_H,
  PLOT_W,
  SVG_H,
  SVG_W,
  VOL_FLOOR_Y,
} from "./chart-geometry";
import { VOLUME_LIFT } from "./chart-overlays";
import styles from "./Depth.module.css";
import { type ChartRange, formatAxisTime, formatCandleTime, type SeriesPoint } from "./types";

export { buildCandleGeometry, type ChartGeometry };

export interface MultiRangeChartPlotProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly priceOn: boolean;
  readonly geometry: ChartGeometry;
  readonly overlays: OverlayGeometry;
  readonly volumePoints: readonly SeriesPoint[];
  readonly volumePeriodMs: number | null;
  readonly volumeOn: boolean;
  readonly toneColor: string;
  readonly activeIdx: number | null;
  readonly onHoverIndex: (idx: number | null) => void;
  readonly eventClusters?: readonly ChartEventCluster[];
  readonly selectedEventId?: string | null;
  readonly onSelectEvent?: (cluster: ChartEventCluster) => void;
  readonly smartMoneyAvgEntryUsd?: number | null;
  readonly currentPriceUsd?: number | null;
}

export function MultiRangeChartPlot({
  symbol,
  range,
  priceOn,
  geometry,
  overlays,
  volumePoints,
  volumePeriodMs,
  volumeOn,
  toneColor,
  activeIdx,
  onHoverIndex,
  eventClusters = [],
  selectedEventId = null,
  onSelectEvent,
  smartMoneyAvgEntryUsd = null,
  currentPriceUsd = null,
}: MultiRangeChartPlotProps) {
  const plotRef = useRef<HTMLDivElement>(null);
  const plotWidth = useMeasuredWidth(plotRef, 960);
  const svgScale = Math.max(0.4, plotWidth / SVG_W);
  const total = geometry.points.length;
  const activePoint =
    activeIdx !== null
      ? (geometry.points[activeIdx] ?? null)
      : (geometry.points[total - 1] ?? null);

  const hasVolume = overlays.volumeBars.length > 0;
  const hasLineOverlays = overlays.lines.length > 0;
  const priceColor = hasLineOverlays ? "var(--chart-price)" : toneColor;
  const dotHeight = hasVolume ? Math.round(PLOT_H * (1 - VOLUME_LIFT)) : PLOT_H;

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (total < 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * SVG_W;
    const clamped = Math.max(PAD_LEFT, Math.min(PAD_LEFT + PLOT_W, svgX));
    onHoverIndex(nearestPointIndex(geometry.points, clamped));
  };

  const firstPrice = geometry.points[0]?.candle.o ?? geometry.points[0]?.candle.c ?? null;
  const hoverChangePct =
    activeIdx !== null && activePoint !== null && firstPrice !== null && firstPrice > 0
      ? ((activePoint.candle.c - firstPrice) / firstPrice) * 100
      : null;
  const hoverRows =
    activeIdx !== null && activePoint !== null
      ? buildHoverRows(
          overlays,
          activeIdx,
          activePoint.candle.t,
          volumeOn,
          volumePoints,
          volumePeriodMs,
        )
      : [];

  const pillY = activePoint
    ? Math.max(PAD_TOP + 10, Math.min(BASE_Y - 10, activePoint.y))
    : PAD_TOP + 10;
  const pillLabel = activePoint ? formatAxisValue(activePoint.candle.c, "price") : "—";
  const bubbleY =
    activeIdx !== null && activePoint !== null
      ? priceOn
        ? activePoint.y
        : (overlays.lines.map((l) => l.ys[activeIdx]).find((y) => y !== null && y !== undefined) ??
          PAD_TOP + PLOT_H * 0.35)
      : PAD_TOP;

  return (
    <div ref={plotRef} className={styles["plotWrap"]}>
      <svg
        className={styles["chartSvg"]}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label={`${symbol} ${range} price and market overlays chart`}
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
            {priceOn ? (
              <text x={SVG_W - 4} y={tick.y + 3.5} textAnchor="end" className={styles["axisLabel"]}>
                {formatAxisValue(tick.value, "price")}
              </text>
            ) : null}
          </g>
        ))}

        {hasVolume ? (
          <line
            x1={PAD_LEFT}
            y1={VOL_FLOOR_Y}
            x2={PAD_LEFT + PLOT_W}
            y2={VOL_FLOOR_Y}
            stroke="var(--border)"
            strokeOpacity={0.5}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}

        {overlays.volumeBars.map((bar) => {
          const hoveredT = activeIdx !== null && activePoint !== null ? activePoint.candle.t : null;
          const isBarHovered = hoveredT !== null && hoveredT >= bar.t0 && hoveredT <= bar.t1;
          return (
            <rect
              key={bar.key}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              rx={1}
              fill={
                bar.dir === "up"
                  ? "var(--chart-up)"
                  : bar.dir === "down"
                    ? "var(--chart-down)"
                    : "var(--chart-volume)"
              }
              fillOpacity={isBarHovered ? 0.9 : 0.44}
            />
          );
        })}

        {priceOn ? (
          <ChartPriceMarks
            geometry={geometry}
            priceColor={priceColor}
            hasLineOverlays={hasLineOverlays}
            dotHeight={dotHeight}
            svgScale={svgScale}
          />
        ) : null}

        {priceOn && smartMoneyAvgEntryUsd !== null ? (
          <ChartSmartMoneyLine
            avgEntryUsd={smartMoneyAvgEntryUsd}
            currentPriceUsd={currentPriceUsd}
            geometry={geometry}
          />
        ) : null}

        {overlays.lines.map((line) => (
          <path
            key={line.id}
            d={line.path}
            fill="none"
            stroke={line.color}
            strokeWidth={3}
            strokeDasharray="0 6"
            strokeLinecap="round"
          />
        ))}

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
            {priceOn ? (
              <circle
                cx={activePoint.x}
                cy={activePoint.y}
                r={4.5}
                fill={priceColor}
                stroke="var(--raised)"
                strokeWidth={2}
              />
            ) : null}
            {overlays.lines.map((line) => {
              const ly = line.ys[activeIdx];
              if (ly === null || ly === undefined) return null;
              return (
                <circle
                  key={`dot-${line.id}`}
                  cx={activePoint.x}
                  cy={ly}
                  r={4}
                  fill={line.color}
                  stroke="var(--raised)"
                  strokeWidth={1.5}
                />
              );
            })}
            <ChartHoverBubble
              crossX={activePoint.x}
              crossY={bubbleY}
              priceOn={priceOn}
              candle={activePoint.candle}
              timeLabel={formatCandleTime(activePoint.candle.t, range)}
              changePct={hoverChangePct}
              rows={hoverRows}
            />
          </>
        ) : null}

        {priceOn && activePoint !== null ? (
          <ChartPricePill pillY={pillY} priceColor={priceColor} label={pillLabel} />
        ) : null}

        {eventClusters.length > 0 && onSelectEvent !== undefined ? (
          <ChartEventSvgPins
            clusters={eventClusters}
            baseY={BASE_Y}
            padTop={PAD_TOP}
            selectedId={selectedEventId}
            onSelect={onSelectEvent}
          />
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
