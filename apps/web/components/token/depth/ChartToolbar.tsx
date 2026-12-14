"use client";

/**
 * Chart toolbar row for `MultiRangeChart`:
 * - Left: `1H 1D 1W 1M 1Y All` timeframe tabs with hover/focus preloading (`onPreviewRange`)
 * - Right: `Compare +` link + Dot-matrix / Candlestick mode toggle + Orderbook split-pane toggle
 */

import Link from "next/link";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import { CHART_RANGES, type ChartEngine, type ChartMode, type ChartRange } from "./types";

export const RANGE_LABELS: Readonly<Record<ChartRange, string>> = {
  "1H": "1H",
  "1D": "1D",
  "1W": "1W",
  "1M": "1M",
  "1Y": "1Y",
  ALL: "All",
};

export interface ChartToolbarProps {
  readonly symbol: string;
  readonly range: ChartRange;
  readonly engine: ChartEngine;
  readonly mode: ChartMode;
  readonly orderbookOpen: boolean;
  readonly onRangeChange: (next: ChartRange) => void;
  readonly onPreviewRange?: (next: ChartRange) => void;
  readonly onEngineChange: (next: ChartEngine) => void;
  readonly onModeChange: (next: ChartMode) => void;
  readonly onToggleOrderbook: () => void;
}

export function ChartToolbar({
  symbol,
  range,
  engine,
  mode,
  orderbookOpen,
  onRangeChange,
  onPreviewRange,
  onEngineChange,
  onModeChange,
  onToggleOrderbook,
}: ChartToolbarProps) {
  return (
    <div className={styles["chartToolbar"]}>
      <div className={styles["toolbarLeft"]}>
        <div className={styles["rangeTabs"]} role="tablist" aria-label="Chart timeframe">
          {CHART_RANGES.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={range === option}
              className={cx(styles["rangeTab"], range === option && styles["rangeTabActive"])}
              onClick={() => onRangeChange(option)}
              onPointerEnter={onPreviewRange ? () => onPreviewRange(option) : undefined}
              onFocus={onPreviewRange ? () => onPreviewRange(option) : undefined}
            >
              {RANGE_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      <div className={styles["toolbarRight"]}>
        <fieldset
          className={cx(styles["engineGroup"], engine === "tradingview" && styles["engineGroupTv"])}
          data-active={engine}
        >
          <legend className={styles["srOnly"]}>Chart view</legend>
          <button
            type="button"
            className={cx(styles["engineBtn"], engine === "pennysia" && styles["engineBtnOn"])}
            aria-pressed={engine === "pennysia"}
            onClick={() => onEngineChange(engine === "pennysia" ? "tradingview" : "pennysia")}
          >
            Pennysia
          </button>
          <button
            type="button"
            className={cx(styles["engineBtn"], engine === "tradingview" && styles["engineBtnOn"])}
            aria-pressed={engine === "tradingview"}
            onClick={() => onEngineChange(engine === "pennysia" ? "tradingview" : "pennysia")}
          >
            TradingView
          </button>
        </fieldset>

        <Link
          href={`/compare?tokens=${encodeURIComponent(symbol)}`}
          className={styles["compareBtn"]}
        >
          <span>Compare</span>
          <span aria-hidden="true">+</span>
        </Link>

        {engine === "pennysia" ? (
          <fieldset
            className={cx(styles["modeGroup"], mode === "candles" && styles["modeGroupCandles"])}
            data-active={mode}
          >
            <legend className={styles["srOnly"]}>Chart style</legend>
            <button
              type="button"
              className={cx(styles["iconToggle"], mode === "dots" && styles["iconToggleOn"])}
              aria-pressed={mode === "dots"}
              aria-label="Dot matrix chart"
              title="Dot matrix chart"
              onClick={() => onModeChange(mode === "dots" ? "candles" : "dots")}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 17l5-5 4 3 7-8" />
                <circle cx="19" cy="7" r="1.5" fill="currentColor" />
              </svg>
            </button>
            <button
              type="button"
              className={cx(styles["iconToggle"], mode === "candles" && styles["iconToggleOn"])}
              aria-pressed={mode === "candles"}
              aria-label="Candlestick chart"
              title="Candlestick chart"
              onClick={() => onModeChange(mode === "dots" ? "candles" : "dots")}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M8 4v3M8 15v5M16 5v4M16 17v3" />
                <rect x="6" y="7" width="4" height="8" rx="1" />
                <rect x="14" y="9" width="4" height="8" rx="1" />
              </svg>
            </button>
          </fieldset>
        ) : null}

        <button
          type="button"
          className={cx(styles["bookToggle"], orderbookOpen && styles["bookToggleOn"])}
          aria-pressed={orderbookOpen}
          aria-label={orderbookOpen ? "Hide orderbook" : "Show orderbook"}
          title={orderbookOpen ? "Hide live orderbook" : "Show live orderbook"}
          onClick={onToggleOrderbook}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z" />
            <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v18h5.5a2.5 2.5 0 0 0 2.5-2.5v-13Z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
