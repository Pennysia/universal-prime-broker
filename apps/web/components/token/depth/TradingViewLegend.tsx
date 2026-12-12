"use client";

/**
 * Top-left TradingView-styled OHLCV readout and inline indicator toggles (`EMA 9`, `EMA 21`,
 * `MA 50`, `BB`) for `TradingViewChart`.
 */

import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { RANGE_LABELS } from "./ChartToolbar";
import styles from "./Depth.module.css";
import type { CandlePoint, ChartRange } from "./types";

export type TvIndicatorId = "ema9" | "ema21" | "ma50" | "bb";

export interface TvIndicatorReadout {
  readonly id: TvIndicatorId;
  readonly label: string;
  readonly active: boolean;
  readonly value: number | null;
}

export interface TradingViewLegendProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly candle: CandlePoint | null;
  readonly volumeUsd: number | null;
  readonly indicators: readonly TvIndicatorReadout[];
  readonly onToggleIndicator: (id: TvIndicatorId) => void;
}

const DOT_CLASS: Readonly<Record<TvIndicatorId, string>> = {
  ema9: "tvDotEma9",
  ema21: "tvDotEma21",
  ma50: "tvDotMa50",
  bb: "tvDotBb",
};

export function TradingViewLegend({
  symbol,
  range,
  candle,
  volumeUsd,
  indicators,
  onToggleIndicator,
}: TradingViewLegendProps) {
  const up = candle !== null ? candle.c >= candle.o : true;
  const pct = candle !== null && candle.o > 0 ? ((candle.c - candle.o) / candle.o) * 100 : null;
  const toneClass = up ? styles["tvUp"] : styles["tvDown"];

  return (
    <div className={styles["tvLegend"]}>
      <div className={styles["tvOhlcRow"]}>
        <span className={styles["tvSymbol"]}>
          {symbol}/USD · {RANGE_LABELS[range]}
        </span>
        {candle !== null ? (
          <span className={styles["tvOhlcVals"]}>
            <span>
              <span className={styles["tvKey"]}>O</span>
              <span className={toneClass}>{formatUsd(candle.o)}</span>
            </span>
            <span>
              <span className={styles["tvKey"]}>H</span>
              <span className={toneClass}>{formatUsd(candle.h)}</span>
            </span>
            <span>
              <span className={styles["tvKey"]}>L</span>
              <span className={toneClass}>{formatUsd(candle.l)}</span>
            </span>
            <span>
              <span className={styles["tvKey"]}>C</span>
              <span className={toneClass}>{formatUsd(candle.c)}</span>
            </span>
            {pct !== null ? (
              <span className={toneClass}>
                ({pct >= 0 ? "+" : ""}
                {pct.toFixed(2)}%)
              </span>
            ) : null}
            <span>
              <span className={styles["tvKey"]}>Vol</span>
              <span className={styles["tvVolVal"]}>
                {volumeUsd !== null ? formatCompact(volumeUsd) : "—"}
              </span>
            </span>
          </span>
        ) : null}
      </div>

      <fieldset className={styles["tvIndRow"]}>
        <legend className={styles["srOnly"]}>Technical indicators</legend>
        {indicators.map((ind) => (
          <button
            key={ind.id}
            type="button"
            aria-pressed={ind.active}
            className={cx(styles["tvIndBtn"], ind.active && styles["tvIndBtnOn"])}
            onClick={() => onToggleIndicator(ind.id)}
          >
            <span className={cx(styles["tvDot"], styles[DOT_CLASS[ind.id]])} aria-hidden="true" />
            <span>{ind.label}</span>
            {ind.active && ind.value !== null ? (
              <span className={styles["tvIndVal"]}>{formatUsd(ind.value)}</span>
            ) : null}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
