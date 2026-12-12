"use client";

/**
 * Pure-SVG TradingView-styled Pro Technical Analysis chart:
 * interactive OHLCV legend + EMA 9 / EMA 21 / MA 50 / BB toggles, full crosshair, and zoom.
 */

import { type PointerEvent, useEffect, useMemo, useState } from "react";
import { round1 } from "./chart-geometry";
import styles from "./Depth.module.css";
import {
  TradingViewLegend,
  type TvIndicatorId,
  type TvIndicatorReadout,
} from "./TradingViewLegend";
import { TradingViewSvgLayers } from "./TradingViewSvg";
import {
  buildTvPlotModel,
  TV_BASE_Y,
  TV_H,
  TV_MIN_ZOOM,
  TV_PAD_L,
  TV_PAD_T,
  TV_W,
} from "./tv-layout";
import type { CandlePoint, ChartRange, SeriesPoint } from "./types";

export interface TradingViewChartProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly candles: readonly CandlePoint[];
  readonly volumePoints?: readonly SeriesPoint[];
  readonly volumePeriodMs?: number | null;
}

export function TradingViewChart({
  symbol,
  range,
  candles,
  volumePoints = [],
  volumePeriodMs = null,
}: TradingViewChartProps) {
  const [indicatorsOn, setIndicatorsOn] = useState<ReadonlySet<TvIndicatorId>>(
    () => new Set<TvIndicatorId>(["ema9", "ema21"]),
  );
  const [zoomCount, setZoomCount] = useState<number>(candles.length);
  const [hover, setHover] = useState<{ readonly idx: number; readonly y: number } | null>(null);

  useEffect(() => {
    setZoomCount(candles.length);
    setHover(null);
  }, [candles]);

  const toggleIndicator = (id: TvIndicatorId) => {
    setIndicatorsOn((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const model = useMemo(
    () => buildTvPlotModel(candles, zoomCount, indicatorsOn, volumePoints, volumePeriodMs),
    [candles, zoomCount, indicatorsOn, volumePoints, volumePeriodMs],
  );

  const n = model.slice.length;
  const focusIdx = hover !== null && hover.idx < n ? hover.idx : n - 1;
  const focusCandle = model.slice[focusIdx] ?? null;
  const focusVol = model.bars[focusIdx]?.volUsd ?? null;
  const lastCandle = model.slice[n - 1] ?? null;
  const isZoomed = n < candles.length;

  const readouts: TvIndicatorReadout[] = [
    {
      id: "ema9",
      label: "EMA 9",
      active: indicatorsOn.has("ema9"),
      value: model.ema9[focusIdx] ?? null,
    },
    {
      id: "ema21",
      label: "EMA 21",
      active: indicatorsOn.has("ema21"),
      value: model.ema21[focusIdx] ?? null,
    },
    {
      id: "ma50",
      label: "MA 50",
      active: indicatorsOn.has("ma50"),
      value: model.ma50[focusIdx] ?? null,
    },
    { id: "bb", label: "BB", active: indicatorsOn.has("bb"), value: model.bbMid[focusIdx] ?? null },
  ];

  const handleMove = (event: PointerEvent<SVGSVGElement>) => {
    if (n < 1) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * TV_W;
    const svgY = ((event.clientY - rect.top) / rect.height) * TV_H;
    const idx = Math.max(0, Math.min(n - 1, Math.floor((svgX - TV_PAD_L) / model.slotW)));
    setHover({ idx, y: round1(Math.max(TV_PAD_T, Math.min(TV_BASE_Y, svgY))) });
  };

  return (
    <div className={styles["tvWrap"]}>
      <TradingViewLegend
        symbol={symbol}
        range={range}
        candle={focusCandle}
        volumeUsd={focusVol}
        indicators={readouts}
        onToggleIndicator={toggleIndicator}
      />

      <div className={styles["tvPlotBox"]}>
        <svg
          className={styles["tvSvg"]}
          viewBox={`0 0 ${TV_W} ${TV_H}`}
          role="img"
          aria-label={`${symbol} ${range} TradingView technical candlestick chart`}
          onPointerMove={handleMove}
          onPointerLeave={() => setHover(null)}
        >
          <TradingViewSvgLayers model={model} range={range} lastCandle={lastCandle} hover={hover} />
        </svg>

        {candles.length > TV_MIN_ZOOM ? (
          <fieldset className={styles["tvZoomBar"]}>
            <legend className={styles["srOnly"]}>Chart zoom</legend>
            <button
              type="button"
              className={styles["tvZoomBtn"]}
              aria-label="Zoom in"
              disabled={n <= TV_MIN_ZOOM}
              onClick={() => setZoomCount((c) => Math.max(TV_MIN_ZOOM, Math.floor(c * 0.7)))}
            >
              +
            </button>
            <button
              type="button"
              className={styles["tvZoomBtn"]}
              aria-label="Zoom out"
              disabled={!isZoomed}
              onClick={() => setZoomCount((c) => Math.min(candles.length, Math.ceil(c * 1.45)))}
            >
              −
            </button>
            {isZoomed ? (
              <button
                type="button"
                className={styles["tvZoomBtn"]}
                aria-label="Reset zoom"
                onClick={() => setZoomCount(candles.length)}
              >
                Reset
              </button>
            ) : null}
          </fieldset>
        ) : null}
      </div>
    </div>
  );
}
