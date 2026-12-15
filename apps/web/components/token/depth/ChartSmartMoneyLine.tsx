"use client";

/**
 * Pure-SVG "Smart-Money Avg Entry" horizontal reference line, translucent cost-basis band,
 * and labeled badge for `MultiRangeChartPlot`. Renders ONLY when `avgEntryUsd` is finite & > 0
 * (server/client gate enforces >= 3 traders with positive `avgBuyPriceUsd`).
 */

import { formatUsd } from "../../../lib/market/catalog";
import { computeCostBasisDeltaPct, formatSignedPct } from "../TokenSmartMoneyMath";
import {
  BASE_Y,
  type ChartGeometry,
  PAD_LEFT,
  PAD_TOP,
  PLOT_H,
  PLOT_W,
  round1,
} from "./chart-geometry";
import styles from "./Depth.module.css";

export interface SmartMoneyProjection {
  readonly placement: "in_range" | "above" | "below";
  readonly lineY: number;
  readonly pillY: number;
  readonly bandTop: number | null;
  readonly bandHeight: number | null;
  readonly deltaPct: number | null;
  readonly label: string;
}

/** Projects `avgEntryUsd` onto the chart's price Y-domain; returns null when inputs invalid. */
export function projectSmartMoneyLine(
  avgEntryUsd: number | null | undefined,
  currentPriceUsd: number | null | undefined,
  geometry: ChartGeometry,
): SmartMoneyProjection | null {
  if (
    avgEntryUsd === null ||
    avgEntryUsd === undefined ||
    !Number.isFinite(avgEntryUsd) ||
    avgEntryUsd <= 0
  ) {
    return null;
  }
  const domSpan = geometry.domHi - geometry.domLo;
  if (!Number.isFinite(domSpan) || domSpan <= 0) return null;

  const toY = (v: number): number =>
    round1(PAD_TOP + (1 - (v - geometry.domLo) / domSpan) * PLOT_H);
  const rawY = toY(avgEntryUsd);
  const placement: SmartMoneyProjection["placement"] =
    rawY < PAD_TOP ? "above" : rawY > BASE_Y ? "below" : "in_range";

  const latestClose = geometry.points[geometry.points.length - 1]?.candle.c ?? null;
  const livePrice =
    currentPriceUsd !== null &&
    currentPriceUsd !== undefined &&
    Number.isFinite(currentPriceUsd) &&
    currentPriceUsd > 0
      ? currentPriceUsd
      : latestClose;

  const deltaPct = computeCostBasisDeltaPct(livePrice, avgEntryUsd);
  const deltaText = deltaPct !== null ? ` (${formatSignedPct(deltaPct)})` : "";
  const prefix = placement === "above" ? "▲ " : placement === "below" ? "▼ " : "";
  const label = `${prefix}Smart money avg ${formatUsd(avgEntryUsd)}${deltaText}`;

  const lineY = placement === "in_range" ? rawY : placement === "above" ? PAD_TOP + 2 : BASE_Y - 2;
  const pillY =
    placement === "in_range"
      ? Math.max(PAD_TOP + 11, Math.min(BASE_Y - 11, rawY))
      : placement === "above"
        ? PAD_TOP + 11
        : BASE_Y - 11;

  let bandTop: number | null = null;
  let bandHeight: number | null = null;
  if (placement === "in_range" && livePrice !== null && livePrice > 0) {
    const liveY = Math.max(PAD_TOP, Math.min(BASE_Y, toY(livePrice)));
    const top = Math.min(lineY, liveY);
    const height = Math.abs(liveY - lineY);
    if (height >= 2) {
      bandTop = round1(top);
      bandHeight = round1(height);
    }
  }

  return { placement, lineY, pillY, bandTop, bandHeight, deltaPct, label };
}

export interface ChartSmartMoneyLineProps {
  readonly avgEntryUsd: number | null | undefined;
  readonly currentPriceUsd: number | null | undefined;
  readonly geometry: ChartGeometry;
}

export function ChartSmartMoneyLine({
  avgEntryUsd,
  currentPriceUsd,
  geometry,
}: ChartSmartMoneyLineProps) {
  const proj = projectSmartMoneyLine(avgEntryUsd, currentPriceUsd, geometry);
  if (proj === null) return null;

  const toneColor =
    proj.deltaPct === null
      ? "var(--chart-s4)"
      : proj.deltaPct >= 0
        ? "var(--chart-up)"
        : "var(--chart-down)";
  const pillWidth = Math.min(PLOT_W - 12, Math.max(148, proj.label.length * 6.2 + 16));
  const pillX = PAD_LEFT + 6;

  return (
    <g aria-label={proj.label}>
      {proj.placement === "in_range" && proj.bandTop !== null && proj.bandHeight !== null ? (
        <rect
          x={PAD_LEFT}
          y={proj.bandTop}
          width={PLOT_W}
          height={proj.bandHeight}
          fill={toneColor}
          fillOpacity={0.08}
        />
      ) : null}
      {proj.placement === "in_range" ? (
        <line
          x1={PAD_LEFT}
          y1={proj.lineY}
          x2={PAD_LEFT + PLOT_W}
          y2={proj.lineY}
          stroke="var(--chart-s4)"
          strokeWidth={1.5}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      <rect
        x={pillX}
        y={round1(proj.pillY - 9.5)}
        width={round1(pillWidth)}
        height={19}
        rx={5}
        fill="var(--raised)"
        stroke="var(--chart-s4)"
        strokeWidth={1}
      />
      <text x={pillX + 8} y={round1(proj.pillY + 3.5)} className={styles["smartMoneyPillText"]}>
        {proj.label}
      </text>
    </g>
  );
}
