"use client";

/**
 * Compact Polymarket-style portfolio equity chart rendered with Pennysia's signature dot-matrix
 * SVG field (`dotField`). Supports `1D` / `7D` switching and pointer hover scrub with zero inline styles.
 */

import { type PointerEvent, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import {
  DOT_CORE_WIDTH,
  DOT_HALO_WIDTH,
  dotField,
  dotGridForBox,
  dotOpacity,
  dotSize,
  dotY,
} from "../visuals/DotSpark";
import styles from "./pages.module.css";
import type { PortfolioChartRange, PortfolioEquitySeries } from "./portfolio-equity-chart";

export interface PortfolioChartHover {
  readonly valueUsd: number;
  readonly deltaUsd: number;
  readonly changePct: number | null;
}

export interface PortfolioDotChartProps {
  readonly range: PortfolioChartRange;
  readonly series: PortfolioEquitySeries | null;
  readonly has7d: boolean;
  readonly onRangeChange: (next: PortfolioChartRange) => void;
  readonly onHoverChange?: (hover: PortfolioChartHover | null) => void;
}

const CHART_GRID = dotGridForBox(300, 68);
const RANGES: readonly PortfolioChartRange[] = ["1D", "7D"];

export function PortfolioDotChart({
  range,
  series,
  has7d,
  onRangeChange,
  onHoverChange,
}: PortfolioDotChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const points = series?.points ?? [];
  const scale = CHART_GRID.scale ?? 0.7;
  const { field, lo, hi } = useMemo(() => {
    if (points.length < 2) return { field: null, lo: 0, hi: 0 };
    const minVal = Math.min(...points);
    const maxVal = Math.max(...points);
    const pad = maxVal === minVal ? Math.max(Math.abs(maxVal) * 0.002, 0.01) : 0;
    const loBound = minVal - pad;
    const hiBound = maxVal + pad;
    return {
      field: dotField(points, CHART_GRID, [loBound, hiBound]),
      lo: loBound,
      hi: hiBound,
    };
  }, [points]);

  const isUp =
    series?.changePct !== null && series?.changePct !== undefined
      ? series.changePct >= 0
      : (series?.deltaUsd ?? 0) >= 0;
  const toneClass =
    series === null ? styles["pfChartFlat"] : isUp ? styles["pfChartUp"] : styles["pfChartDown"];

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (series === null || points.length < 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const idx = Math.round(frac * (points.length - 1));
    setHoverIdx(idx);
    const valueUsd = points[idx] ?? series.endUsd;
    const deltaUsd = valueUsd - series.startUsd;
    const changePct = series.startUsd > 0 ? (deltaUsd / series.startUsd) * 100 : null;
    onHoverChange?.({ valueUsd, deltaUsd, changePct });
  };

  const clearHover = () => {
    setHoverIdx(null);
    onHoverChange?.(null);
  };

  const hoverX =
    hoverIdx !== null && points.length > 1
      ? Math.round((hoverIdx / (points.length - 1)) * 294 * 10) / 10 + 3
      : null;
  const hoverY =
    hoverIdx !== null && points[hoverIdx] !== undefined
      ? Math.round(dotY(points[hoverIdx] as number, lo, hi) * 10) / 10
      : null;

  return (
    <div className={styles["pfChartWrap"]}>
      <div className={styles["pfChartHead"]}>
        <div className={styles["pfRangeTabs"]} role="tablist" aria-label="Portfolio chart range">
          {RANGES.map((r) => {
            const disabled = r === "7D" && !has7d;
            const active = range === r;
            return (
              <button
                key={r}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                className={cx(styles["pfRangeBtn"], active && styles["pfRangeBtnActive"])}
                onClick={() => {
                  clearHover();
                  onRangeChange(r);
                }}
              >
                {r}
              </button>
            );
          })}
        </div>
      </div>

      {field === null ? (
        <div className={styles["pfChartEmpty"]}>
          <svg
            viewBox="0 0 300 68"
            className={styles["pfChartSvg"]}
            role="img"
            aria-label="Portfolio history unavailable"
          >
            <line
              x1="4"
              y1="36"
              x2="296"
              y2="36"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="2 6"
              strokeLinecap="round"
              opacity="0.35"
            />
          </svg>
        </div>
      ) : (
        <svg
          className={cx(styles["pfChartSvg"], toneClass)}
          viewBox="0 0 300 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Portfolio ${range} value chart`}
          onPointerMove={handlePointerMove}
          onPointerLeave={clearHover}
        >
          {field.levels.map((d, level) =>
            d ? (
              <path
                key={`dot-lvl-${dotSize(level)}`}
                d={d}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={Math.round(dotSize(level) * scale * 10) / 10}
                strokeOpacity={Math.round(dotOpacity(level) * 1000) / 1000}
                vectorEffect="non-scaling-stroke"
              />
            ) : null,
          )}
          {hoverX !== null && hoverY !== null ? (
            <>
              <line
                x1={hoverX}
                y1={4}
                x2={hoverX}
                y2={96}
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="2 3"
                strokeOpacity="0.45"
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={`M${hoverX} ${hoverY}h0`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={DOT_HALO_WIDTH}
                strokeOpacity={0.28}
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={`M${hoverX} ${hoverY}h0`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={DOT_CORE_WIDTH}
                vectorEffect="non-scaling-stroke"
              />
            </>
          ) : (
            <>
              <path
                d={`M${field.end.x} ${field.end.y}h0`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={DOT_HALO_WIDTH}
                strokeOpacity={0.26}
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={`M${field.end.x} ${field.end.y}h0`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={DOT_CORE_WIDTH}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
      )}
    </div>
  );
}
