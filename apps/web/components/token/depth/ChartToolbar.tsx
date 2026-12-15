"use client";

/**
 * Chart toolbar row for `MultiRangeChart`:
 * - Left: `1H 1D 1W 1M 1Y All` timeframe tabs with hover/focus preloading (`onPreviewRange`)
 * - Right: `Compare +` link + Dot-matrix / Candlestick mode toggle + Orderbook split-pane toggle
 */

import Link from "next/link";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import type { ChartScope } from "./MultiRangeChartScope";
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
  readonly scope?: ChartScope;
  readonly effectiveScope?: ChartScope;
  readonly scopeFallbackReason?: string | null;
  readonly orderbookOpen: boolean;
  readonly onRangeChange: (next: ChartRange) => void;
  readonly onPreviewRange?: (next: ChartRange) => void;
  readonly onScopeChange?: (next: ChartScope) => void;
  readonly onEngineChange: (next: ChartEngine) => void;
  readonly onModeChange: (next: ChartMode) => void;
  readonly onToggleOrderbook: () => void;
}

export function ChartToolbar({
  symbol,
  range,
  engine,
  mode,
  scope = "pool",
  effectiveScope = "pool",
  scopeFallbackReason = null,
  orderbookOpen,
  onRangeChange,
  onPreviewRange,
  onScopeChange,
  onEngineChange,
  onModeChange,
  onToggleOrderbook,
}: ChartToolbarProps) {
  const showFallback =
    engine === "pennysia" &&
    scope === "all-pools" &&
    effectiveScope === "pool" &&
    scopeFallbackReason !== null;
  return (
    <div className={styles["chartToolbar"]}>
      {engine === "pennysia" ? (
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

          {onScopeChange !== undefined ? (
            <fieldset className={styles["scopeGroup"]} aria-label="Chart liquidity scope">
              <legend className={styles["srOnly"]}>Chart liquidity scope</legend>
              <button
                type="button"
                className={cx(styles["scopeBtn"], scope === "pool" && styles["scopeBtnOn"])}
                aria-pressed={scope === "pool"}
                onClick={() => onScopeChange("pool")}
              >
                Pool
              </button>
              <button
                type="button"
                className={cx(styles["scopeBtn"], scope === "all-pools" && styles["scopeBtnOn"])}
                aria-pressed={scope === "all-pools"}
                onClick={() => onScopeChange("all-pools")}
              >
                All Pools
              </button>
            </fieldset>
          ) : null}

          {showFallback ? (
            <span
              className={styles["scopeFallback"]}
              title={`All Pools unavailable (${scopeFallbackReason}); showing primary pool.`}
            >
              Pool fallback
            </span>
          ) : null}
        </div>
      ) : null}

      <div className={styles["toolbarRight"]}>
        <fieldset className={styles["engineGroup"]} data-active={engine}>
          <legend className={styles["srOnly"]}>Chart provider</legend>
          <button
            type="button"
            className={cx(styles["engineBtn"], engine === "pennysia" && styles["engineBtnOn"])}
            aria-pressed={engine === "pennysia"}
            aria-label="Pennysia chart"
            title="Pennysia chart"
            onClick={() => onEngineChange("pennysia")}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 5v14h16" />
              <path d="m7.5 14 4-4 3 3 5-5.5" />
            </svg>
          </button>
          <button
            type="button"
            className={cx(styles["engineBtn"], engine === "tradingview" && styles["engineBtnOn"])}
            aria-pressed={engine === "tradingview"}
            aria-label="TradingView chart"
            title="TradingView chart"
            onClick={() => onEngineChange("tradingview")}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className={styles["tvBrandIcon"]}
            >
              <rect x="2" y="2" width="20" height="20" rx="4" className={styles["tvBadgeBg"]} />
              <path
                d="M5.5 8.5h5.8v2.2H9.4v5.8H7.2v-5.8H5.5V8.5Z"
                className={styles["tvBadgeInk"]}
              />
              <circle cx="13.1" cy="10.2" r="1.45" className={styles["tvBadgeInk"]} />
              <path d="M15.9 8.5h2.4l-3.4 8h-2.4l3.4-8Z" className={styles["tvBadgeInk"]} />
            </svg>
          </button>
          <button
            type="button"
            className={cx(styles["engineBtn"], engine === "geckoterminal" && styles["engineBtnOn"])}
            aria-pressed={engine === "geckoterminal"}
            aria-label="GeckoTerminal chart"
            title="GeckoTerminal chart"
            onClick={() => onEngineChange("geckoterminal")}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 2.4c2.1 0 3.7 1.2 4.7 2.8 1.9.7 3.8 2.1 4.2 4.3.4 2.2-.7 4.4-2.2 5.9-.5 2.1-1.9 4.5-4.4 5.6-2.4 1.1-5.5.7-7.4-1.2-1.8-1.8-2.3-4.3-3.1-6.5-.8-2.1-.6-4.7 1-6.5C6.4 4.8 9.2 2.4 12 2.4Z"
                className={styles["gtBadgeOuter"]}
              />
              <path
                d="M12.3 6.2c2.5 0 4.5 1.8 4.8 4.2.3 2.5-1.1 5.3-3.1 7.1-1.2 1.1-3.1 1.1-4.3 0-1.4-1.3-2.1-3.3-2.5-5.1-.5-2.6 1.5-6.2 5.1-6.2Z"
                className={styles["gtBadgeInner"]}
              />
              <circle cx="11.2" cy="10.1" r="1.9" className={styles["gtEyeWhite"]} />
              <circle cx="11.6" cy="9.9" r="0.95" className={styles["gtEyePupil"]} />
            </svg>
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
