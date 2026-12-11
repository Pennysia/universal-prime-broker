"use client";

/**
 * Interactive pure-SVG multi-timeframe chart (`1H | 1D | 1W | 1M | 1Y | All`) with metric switcher
 * (`Price` / `Market cap`), Dot-matrix / Candlestick mode toggle, `Compare +` link, and toggleable
 * live `TokenOrderbook` split-pane (default closed: zero orderbook requests until opened).
 */

import { useCallback, useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress } from "../../../lib/ui/links";
import { ExternalLink } from "../../ui/ExternalLink";
import { ChangeBadge } from "../../visuals/Change";
import { ChartToolbar, RANGE_LABELS } from "./ChartToolbar";
import { buildCandleGeometry } from "./chart-geometry";
import styles from "./Depth.module.css";
import { MultiRangeChartPlot } from "./MultiRangeChartPlot";
import { TokenOrderbook } from "./TokenOrderbook";
import {
  type CandlePoint,
  type ChartMetric,
  type ChartMode,
  type ChartRange,
  formatCandleTime,
  type OrderbookResponse,
  type TokenChartResponse,
} from "./types";

export { buildCandleGeometry };

export interface MultiRangeChartProps {
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly defaultRange?: ChartRange | undefined;
  readonly initialData?: TokenChartResponse | null | undefined;
  readonly initialOrderbook?: OrderbookResponse | null | undefined;
  readonly defaultOrderbookOpen?: boolean | undefined;
  readonly className?: string | undefined;
}

function seriesToCandles(
  data: TokenChartResponse | null,
  metric: ChartMetric,
): readonly CandlePoint[] {
  if (data === null) return [];
  if (metric === "mcap" && data.marketCapSeries && data.marketCapSeries.length >= 2) {
    return data.marketCapSeries.map((pt) => ({
      t: pt.t,
      o: pt.v,
      h: pt.v,
      l: pt.v,
      c: pt.v,
      v: null,
    }));
  }
  return data.candles;
}

export function MultiRangeChart({
  mint,
  symbol,
  currentPriceUsd = null,
  defaultRange = "1D",
  initialData = null,
  initialOrderbook = null,
  defaultOrderbookOpen = false,
  className,
}: MultiRangeChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [metric, setMetric] = useState<ChartMetric>("price");
  const [mode, setMode] = useState<ChartMode>("dots");
  const [orderbookOpen, setOrderbookOpen] = useState<boolean>(defaultOrderbookOpen);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [cache, setCache] = useState<Record<string, TokenChartResponse>>(() =>
    initialData !== null ? { [`${initialData.range}:price`]: initialData } : {},
  );
  const cacheKey = `${range}:${metric}`;
  const activeData = cache[cacheKey] ?? null;

  const [loading, setLoading] = useState<boolean>(activeData === null);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (cache[cacheKey] !== undefined && retryNonce === 0) {
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ range });
    if (metric === "mcap") params.set("metric", "mcap");
    const url = `/api/v1/tokens/${encodeURIComponent(mint)}/chart?${params.toString()}`;
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TokenChartResponse;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setCache((prev) => ({ ...prev, [cacheKey]: payload }));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Chart request failed");
        setLoading(false);
      });
    return () => controller.abort();
  }, [mint, range, metric, cacheKey, cache, retryNonce]);

  const selectRange = useCallback((next: ChartRange) => {
    setRange(next);
    setHoverIdx(null);
    setRetryNonce(0);
  }, []);

  const selectMetric = useCallback((next: ChartMetric) => {
    setMetric(next);
    if (next === "mcap") setMode("dots");
    setHoverIdx(null);
    setRetryNonce(0);
  }, []);

  const candles = seriesToCandles(activeData, metric);
  const hasSeries = candles.length >= 2;
  const effectiveMode: ChartMode = metric === "mcap" ? "dots" : mode;
  const geometry = hasSeries ? buildCandleGeometry(candles, effectiveMode === "candles") : null;
  const firstCandle = candles[0] ?? null;
  const lastCandle = candles[candles.length - 1] ?? null;
  const activeIdx = hoverIdx !== null && hoverIdx < candles.length ? hoverIdx : null;
  const activeCandle = activeIdx !== null ? (candles[activeIdx] ?? lastCandle) : lastCandle;

  const displayVal =
    activeIdx !== null
      ? (activeCandle?.c ?? null)
      : metric === "price"
        ? (currentPriceUsd ?? lastCandle?.c ?? null)
        : (lastCandle?.c ?? null);
  const baseOpen = firstCandle?.o ?? firstCandle?.c ?? null;
  const compareClose = activeIdx !== null ? (activeCandle?.c ?? null) : (lastCandle?.c ?? null);
  const periodReturnPct =
    baseOpen !== null && baseOpen > 0 && compareClose !== null
      ? ((compareClose - baseOpen) / baseOpen) * 100
      : null;

  const toneColor =
    periodReturnPct === null || periodReturnPct >= 0 ? "var(--chart-up)" : "var(--chart-down)";
  const timeLabel =
    activeIdx !== null && activeCandle !== null ? formatCandleTime(activeCandle.t, range) : range;
  const poolHref = activeData?.poolAddress ? poolUrl(activeData.poolAddress) : null;
  const sourceLabel =
    activeData?.source === "geckoterminal"
      ? "GeckoTerminal"
      : activeData?.source === "coingecko"
        ? "CoinGecko"
        : "Unavailable";

  return (
    <section className={cx(styles["chartSection"], className)} aria-label={`${symbol} price chart`}>
      <ChartToolbar
        symbol={symbol}
        metric={metric}
        range={range}
        mode={effectiveMode}
        orderbookOpen={orderbookOpen}
        onMetricChange={selectMetric}
        onRangeChange={selectRange}
        onModeChange={setMode}
        onToggleOrderbook={() => setOrderbookOpen((prev) => !prev)}
      />

      <div className={cx(styles["chartSplit"], orderbookOpen && styles["chartSplitOpen"])}>
        <div className={styles["chartMain"]}>
          {geometry !== null ? (
            <MultiRangeChartPlot
              symbol={symbol}
              range={range}
              metric={metric}
              mode={effectiveMode}
              geometry={geometry}
              toneColor={toneColor}
              activeIdx={activeIdx}
              onHoverIndex={setHoverIdx}
            />
          ) : (
            <div className={styles["emptyPlot"]} role="status">
              <span>
                {loading
                  ? `Loading ${RANGE_LABELS[range]} chart…`
                  : `Chart data unavailable for ${RANGE_LABELS[range]}`}
              </span>
              {!loading && (error !== null || activeData?.reason) ? (
                <span className={styles["emptyReason"]}>{error ?? activeData?.reason}</span>
              ) : null}
              {!loading && error !== null ? (
                <button
                  type="button"
                  className={styles["retryBtn"]}
                  onClick={() => setRetryNonce((n) => n + 1)}
                >
                  Retry
                </button>
              ) : null}
            </div>
          )}
        </div>

        <TokenOrderbook
          mint={mint}
          symbol={symbol}
          open={orderbookOpen}
          initialData={initialOrderbook}
        />
      </div>

      <div className={styles["chartControls"]}>
        <div className={styles["chartMeta"]}>
          {activeIdx !== null && activeCandle !== null ? (
            <>
              <data className={styles["hoverPrice"]} value={displayVal ?? ""}>
                {metric === "mcap" ? formatCompact(displayVal) : formatUsd(displayVal)}
              </data>
              <ChangeBadge value={periodReturnPct} variant="pill" period={RANGE_LABELS[range]} />
              <span className={styles["chartTime"]}>{timeLabel}</span>
              {metric === "price" ? (
                <span className={styles["ohlcRow"]}>
                  <span className={styles["ohlcItem"]}>
                    <span className={styles["ohlcKey"]}>O</span>
                    {formatUsd(activeCandle.o)}
                  </span>
                  <span className={styles["ohlcItem"]}>
                    <span className={styles["ohlcKey"]}>H</span>
                    {formatUsd(activeCandle.h)}
                  </span>
                  <span className={styles["ohlcItem"]}>
                    <span className={styles["ohlcKey"]}>L</span>
                    {formatUsd(activeCandle.l)}
                  </span>
                  <span className={styles["ohlcItem"]}>
                    <span className={styles["ohlcKey"]}>C</span>
                    {formatUsd(activeCandle.c)}
                  </span>
                  {activeCandle.v !== null ? (
                    <span className={styles["ohlcItem"]}>
                      <span className={styles["ohlcKey"]}>V</span>
                      {formatCompact(activeCandle.v)}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <ChangeBadge value={periodReturnPct} variant="pill" period={RANGE_LABELS[range]} />
              {geometry !== null && metric === "price" ? (
                <span className={styles["monoMuted"]}>
                  High {formatUsd(geometry.max)} · Low {formatUsd(geometry.min)}
                </span>
              ) : null}
            </>
          )}
        </div>

        <span className={styles["sourceCredit"]}>
          <span>Source: {sourceLabel}</span>
          {activeData?.poolAddress ? (
            <>
              <span aria-hidden="true">·</span>
              <ExternalLink href={poolHref} title={activeData.poolAddress}>
                {shortAddress(activeData.poolAddress)}
              </ExternalLink>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span className={styles["monoMuted"]}>
            {hasSeries ? `${candles.length} candles` : "No candles"}
          </span>
        </span>
      </div>
    </section>
  );
}
