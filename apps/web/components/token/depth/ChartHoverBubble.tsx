"use client";

/**
 * Pure-SVG `<foreignObject>` floating cursor-tracking hover bubble and hover-row builder for
 * `MultiRangeChartPlot`. Uses SVG attributes only (zero inline styles) and flips left/right.
 */

import { formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import {
  BASE_Y,
  type OverlayGeometry,
  PAD_LEFT,
  PAD_TOP,
  PLOT_W,
  type PlottedCandle,
  round1,
} from "./chart-geometry";
import { barAt, formatOverlay, type OverlayId } from "./chart-overlays";
import styles from "./Depth.module.css";
import type { CandlePoint, ChartMode, SeriesPoint } from "./types";

export interface HoverOverlayRow {
  readonly id: OverlayId;
  readonly label: string;
  readonly value: string;
}

export interface ChartHoverBubbleProps {
  readonly crossX: number;
  readonly crossY: number;
  readonly priceOn: boolean;
  readonly mode: ChartMode;
  readonly candle: CandlePoint;
  readonly timeLabel: string;
  readonly changePct: number | null;
  readonly rows: readonly HoverOverlayRow[];
}

const SWATCH_MAP: Readonly<Record<OverlayId, string>> = {
  marketCap: "swatchMarketCap",
  holders: "swatchHolders",
  supply: "swatchSupply",
  volume: "swatchVolume",
  liquidity: "swatchLiquidity",
  traders: "swatchTraders",
};

/** Finds the point index whose SVG x is closest to `targetX`. */
export function nearestPointIndex(points: readonly PlottedCandle[], targetX: number): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    const dist = Math.abs(pt.x - targetX);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** Collects formatted overlay values at `activeIdx` / `timestamp` for the hover bubble. */
export function buildHoverRows(
  overlays: OverlayGeometry,
  activeIdx: number,
  timestamp: number,
  volumeOn: boolean,
  volumePoints: readonly SeriesPoint[],
  volumePeriodMs: number | null,
): HoverOverlayRow[] {
  const rows: HoverOverlayRow[] = [];
  for (const line of overlays.lines) {
    const val = line.values[activeIdx];
    if (val !== null && val !== undefined) {
      rows.push({ id: line.id, label: line.label, value: formatOverlay(line.id, val) });
    }
  }
  if (volumeOn && volumePeriodMs !== null && volumePoints.length > 0) {
    const vol = barAt(volumePoints, volumePeriodMs, timestamp);
    if (vol !== null) {
      rows.push({ id: "volume", label: "Volume", value: formatOverlay("volume", vol) });
    }
  }
  return rows;
}

export function ChartHoverBubble({
  crossX,
  crossY,
  priceOn,
  mode,
  candle,
  timeLabel,
  changePct,
  rows,
}: ChartHoverBubbleProps) {
  if (!priceOn && rows.length === 0) return null;

  const showOhlc = priceOn && mode === "candles";
  const bubbleW = showOhlc ? 218 : 196;
  const headerH = priceOn ? 46 : 24;
  const ohlcH = showOhlc ? 20 : 0;
  const rowsH = rows.length > 0 ? 12 + rows.length * 20 : 0;
  const bubbleH = Math.min(BASE_Y - PAD_TOP, headerH + ohlcH + rowsH + 14);

  const rightEdge = PAD_LEFT + PLOT_W;
  const fitsRight = crossX + 12 + bubbleW <= rightEdge;
  const rawX = fitsRight ? crossX + 12 : crossX - 12 - bubbleW;
  const bx = round1(Math.max(PAD_LEFT + 2, Math.min(rightEdge - bubbleW - 2, rawX)));
  const by = round1(Math.max(PAD_TOP + 2, Math.min(BASE_Y - bubbleH - 2, crossY - bubbleH / 2)));
  const validChange = changePct !== null && Number.isFinite(changePct) ? changePct : null;

  return (
    <foreignObject x={bx} y={by} width={bubbleW} height={bubbleH} pointerEvents="none">
      <div className={styles["hoverBubble"]}>
        {priceOn ? <div className={styles["hoverValue"]}>{formatUsd(candle.c)}</div> : null}

        <div className={styles["hoverMeta"]}>
          <span>{timeLabel}</span>
          {validChange !== null ? (
            <span className={validChange >= 0 ? styles["hoverUp"] : styles["hoverDown"]}>
              {validChange >= 0 ? "+" : "−"}
              {Math.abs(validChange).toFixed(2)}%
            </span>
          ) : null}
        </div>

        {showOhlc ? (
          <div className={styles["hoverOhlc"]}>
            <span>O {formatUsd(candle.o)}</span>
            <span>H {formatUsd(candle.h)}</span>
            <span>L {formatUsd(candle.l)}</span>
          </div>
        ) : null}

        {rows.length > 0 ? (
          <dl className={styles["hoverRows"]}>
            {rows.map((row) => (
              <div key={row.id} className={styles["hoverRow"]}>
                <dt>
                  <span
                    className={cx(styles["swatch"], styles[SWATCH_MAP[row.id]])}
                    aria-hidden="true"
                  />
                  {row.label}
                </dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </foreignObject>
  );
}
