"use client";

/**
 * Pure-SVG TradingView canvas layers (orthogonal grid, candlesticks, volume histogram,
 * EMA/MA/Bollinger overlays, dashed last-price badge, and full interactive crosshair).
 */

import { formatUsd } from "../../../lib/market/catalog";
import { round1 } from "./chart-geometry";
import styles from "./Depth.module.css";
import {
  TV_AXIS_W,
  TV_BASE_Y,
  TV_H,
  TV_PAD_L,
  TV_PAD_T,
  TV_PLOT_W,
  TV_W,
  type TvPlotModel,
} from "./tv-layout";
import { type CandlePoint, type ChartRange, formatAxisTime, formatCandleTime } from "./types";

const TV_UP = "#26a69a";
const TV_DOWN = "#ef5350";
const COLOR_EMA9 = "#2962ff";
const COLOR_EMA21 = "#ff9800";
const COLOR_MA50 = "#e91e63";
const COLOR_BB = "#00bfa5";
const TIME_TAG_W = 104;

export interface TradingViewSvgProps {
  readonly model: TvPlotModel;
  readonly range: ChartRange;
  readonly lastCandle: CandlePoint | null;
  readonly hover: { readonly idx: number; readonly y: number } | null;
}

export function TradingViewSvgLayers({ model, range, lastCandle, hover }: TradingViewSvgProps) {
  const lastColor = model.lastUp ? TV_UP : TV_DOWN;
  const hoverX = hover !== null ? (model.xs[hover.idx] ?? TV_PAD_L) : 0;
  const hoverCandle = hover !== null ? (model.slice[hover.idx] ?? null) : null;
  const timeTagX = round1(
    Math.max(TV_PAD_L, Math.min(TV_PAD_L + TV_PLOT_W - TIME_TAG_W, hoverX - TIME_TAG_W / 2)),
  );

  return (
    <>
      {model.yTicks.map((tick) => (
        <g key={tick.y}>
          <line
            x1={TV_PAD_L}
            y1={tick.y}
            x2={TV_PAD_L + TV_PLOT_W}
            y2={tick.y}
            stroke="var(--border)"
            strokeOpacity={0.5}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          <text x={TV_W - 6} y={tick.y + 3.5} textAnchor="end" className={styles["axisLabel"]}>
            {formatUsd(tick.value)}
          </text>
        </g>
      ))}

      {model.xTicks.map((tick, idx) => (
        <g key={`${tick.t}-${tick.x}`}>
          <line
            x1={tick.x}
            y1={TV_PAD_T}
            x2={tick.x}
            y2={TV_BASE_Y}
            stroke="var(--border)"
            strokeOpacity={0.42}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={tick.x}
            y={TV_H - 8}
            textAnchor={idx === 0 ? "start" : idx === model.xTicks.length - 1 ? "end" : "middle"}
            className={styles["axisLabel"]}
          >
            {formatAxisTime(tick.t, range)}
          </text>
        </g>
      ))}

      <line
        x1={TV_PAD_L + TV_PLOT_W}
        y1={TV_PAD_T}
        x2={TV_PAD_L + TV_PLOT_W}
        y2={TV_BASE_Y}
        stroke="var(--border-strong)"
        strokeWidth={1}
      />
      <line
        x1={TV_PAD_L}
        y1={TV_BASE_Y}
        x2={TV_W}
        y2={TV_BASE_Y}
        stroke="var(--border-strong)"
        strokeWidth={1}
      />

      {model.bbArea ? <path d={model.bbArea} fill={COLOR_BB} fillOpacity={0.08} /> : null}
      {model.bbUpperPath ? (
        <path
          d={model.bbUpperPath}
          fill="none"
          stroke={COLOR_BB}
          strokeWidth={1}
          strokeOpacity={0.7}
        />
      ) : null}
      {model.bbMidPath ? (
        <path
          d={model.bbMidPath}
          fill="none"
          stroke={COLOR_BB}
          strokeWidth={1}
          strokeDasharray="3 3"
        />
      ) : null}
      {model.bbLowerPath ? (
        <path
          d={model.bbLowerPath}
          fill="none"
          stroke={COLOR_BB}
          strokeWidth={1}
          strokeOpacity={0.7}
        />
      ) : null}

      {model.bars.map((bar) =>
        bar.volH > 0 ? (
          <rect
            key={`v-${bar.t}`}
            x={round1(bar.x - model.bodyW / 2)}
            y={round1(TV_BASE_Y - bar.volH)}
            width={model.bodyW}
            height={bar.volH}
            fill={bar.up ? TV_UP : TV_DOWN}
            fillOpacity={0.35}
          />
        ) : null,
      )}

      {model.bars.map((bar) => {
        const color = bar.up ? TV_UP : TV_DOWN;
        return (
          <g key={`c-${bar.t}`}>
            <line
              x1={bar.x}
              y1={bar.yHigh}
              x2={bar.x}
              y2={bar.yLow}
              stroke={color}
              strokeWidth={1}
            />
            <rect
              x={round1(bar.x - model.bodyW / 2)}
              y={bar.yTop}
              width={model.bodyW}
              height={bar.bodyH}
              fill={color}
            />
          </g>
        );
      })}

      {model.ema9Path ? (
        <path d={model.ema9Path} fill="none" stroke={COLOR_EMA9} strokeWidth={1.5} />
      ) : null}
      {model.ema21Path ? (
        <path d={model.ema21Path} fill="none" stroke={COLOR_EMA21} strokeWidth={1.5} />
      ) : null}
      {model.ma50Path ? (
        <path d={model.ma50Path} fill="none" stroke={COLOR_MA50} strokeWidth={1.5} />
      ) : null}

      {lastCandle !== null ? (
        <g>
          <line
            x1={TV_PAD_L}
            y1={model.lastY}
            x2={TV_PAD_L + TV_PLOT_W}
            y2={model.lastY}
            stroke={lastColor}
            strokeWidth={1}
            strokeDasharray="3 3"
            strokeOpacity={0.85}
          />
          <rect
            x={TV_PAD_L + TV_PLOT_W + 2}
            y={round1(model.lastY - 9.5)}
            width={TV_AXIS_W - 4}
            height={19}
            rx={3}
            fill={lastColor}
          />
          <text
            x={TV_PAD_L + TV_PLOT_W + TV_AXIS_W / 2}
            y={round1(model.lastY + 3.5)}
            textAnchor="middle"
            className={styles["tvBadgeText"]}
          >
            {formatUsd(lastCandle.c)}
          </text>
        </g>
      ) : null}

      {hover !== null && hoverCandle !== null ? (
        <g>
          <line
            x1={hoverX}
            y1={TV_PAD_T}
            x2={hoverX}
            y2={TV_BASE_Y}
            stroke="var(--chart-cursor)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <line
            x1={TV_PAD_L}
            y1={hover.y}
            x2={TV_PAD_L + TV_PLOT_W}
            y2={hover.y}
            stroke="var(--chart-cursor)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <rect
            x={TV_PAD_L + TV_PLOT_W + 2}
            y={round1(hover.y - 9.5)}
            width={TV_AXIS_W - 4}
            height={19}
            rx={3}
            fill="var(--primary)"
          />
          <text
            x={TV_PAD_L + TV_PLOT_W + TV_AXIS_W / 2}
            y={round1(hover.y + 3.5)}
            textAnchor="middle"
            className={styles["pricePillText"]}
          >
            {formatUsd(model.yToPrice(hover.y))}
          </text>
          <rect
            x={timeTagX}
            y={TV_BASE_Y + 3}
            width={TIME_TAG_W}
            height={19}
            rx={3}
            fill="var(--primary)"
          />
          <text
            x={round1(timeTagX + TIME_TAG_W / 2)}
            y={TV_BASE_Y + 15.5}
            textAnchor="middle"
            className={styles["pricePillText"]}
          >
            {formatCandleTime(hoverCandle.t, range)}
          </text>
        </g>
      ) : null}
    </>
  );
}
