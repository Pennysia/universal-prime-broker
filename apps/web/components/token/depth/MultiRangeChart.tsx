"use client";

/**
 * Interactive pure-SVG multi-timeframe chart (`1H | 1D | 1W | 1M | 1Y`) fetching
 * `/api/v1/tokens/:mint/chart?range=...`, with pointer crosshair scrubbing, OHLC readout,
 * period return badge, pool attribution note, and fail-closed empty states.
 */

import { useCallback, useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress } from "../../../lib/ui/links";
import { ExternalLink } from "../../ui/ExternalLink";
import { ChangeBadge } from "../../visuals/Change";
import styles from "./Depth.module.css";
import { buildCandleGeometry, MultiRangeChartPlot } from "./MultiRangeChartPlot";
import { CHART_RANGES, type ChartRange, formatCandleTime, type TokenChartResponse } from "./types";

export { buildCandleGeometry };

export interface MultiRangeChartProps {
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly defaultRange?: ChartRange | undefined;
  readonly initialData?: TokenChartResponse | null | undefined;
  readonly className?: string | undefined;
}

export function MultiRangeChart({
  mint,
  symbol,
  currentPriceUsd = null,
  defaultRange = "1D",
  initialData = null,
  className,
}: MultiRangeChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [cache, setCache] = useState<Partial<Record<ChartRange, TokenChartResponse>>>(() =>
    initialData !== null ? { [initialData.range]: initialData } : {},
  );
  const [loading, setLoading] = useState<boolean>(
    initialData === null || initialData.range !== defaultRange,
  );
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const activeData = cache[range] ?? null;

  useEffect(() => {
    if (cache[range] !== undefined && retryNonce === 0) {
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const url = `/api/v1/tokens/${encodeURIComponent(mint)}/chart?range=${range}`;
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TokenChartResponse;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setCache((prev) => ({ ...prev, [range]: payload }));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Chart request failed");
        setLoading(false);
      });
    return () => controller.abort();
  }, [mint, range, cache, retryNonce]);

  const selectRange = useCallback((next: ChartRange) => {
    setRange(next);
    setHoverIdx(null);
    setRetryNonce(0);
  }, []);

  const candles = activeData?.candles ?? [];
  const hasSeries = candles.length >= 2;
  const geometry = hasSeries ? buildCandleGeometry(candles) : null;
  const firstCandle = candles[0] ?? null;
  const lastCandle = candles[candles.length - 1] ?? null;
  const activeIdx = hoverIdx !== null && hoverIdx < candles.length ? hoverIdx : null;
  const activeCandle = activeIdx !== null ? (candles[activeIdx] ?? lastCandle) : lastCandle;

  const displayPrice =
    activeIdx !== null ? (activeCandle?.c ?? null) : (currentPriceUsd ?? lastCandle?.c ?? null);
  const baseOpen = firstCandle?.o ?? firstCandle?.c ?? null;
  const compareClose = activeIdx !== null ? (activeCandle?.c ?? null) : (lastCandle?.c ?? null);
  const periodReturnPct =
    baseOpen !== null && baseOpen > 0 && compareClose !== null
      ? ((compareClose - baseOpen) / baseOpen) * 100
      : null;

  const toneColor =
    periodReturnPct === null || periodReturnPct >= 0 ? "var(--chart-up)" : "var(--chart-down)";
  const timeLabel =
    activeIdx !== null && activeCandle !== null
      ? formatCandleTime(activeCandle.t, range)
      : hasSeries
        ? `${range} close`
        : range;
  const poolHref = activeData?.poolAddress ? poolUrl(activeData.poolAddress) : null;

  return (
    <section className={cx(styles["card"], className)} aria-label={`${symbol} price chart`}>
      <div className={styles["chartHeader"]}>
        <div className={styles["chartReadout"]}>
          <data className={styles["chartPrice"]} value={displayPrice ?? ""}>
            {formatUsd(displayPrice)}
          </data>
          <div className={styles["chartMeta"]}>
            <ChangeBadge value={periodReturnPct} variant="pill" period={range} />
            <span className={styles["chartTime"]}>{timeLabel}</span>
            {activeIdx !== null && activeCandle !== null ? (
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
          </div>
        </div>

        <div className={styles["rangeTabs"]} role="tablist" aria-label="Chart timeframe">
          {CHART_RANGES.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={range === option}
              className={cx(styles["rangeTab"], range === option && styles["rangeTabActive"])}
              onClick={() => selectRange(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {geometry !== null ? (
        <MultiRangeChartPlot
          symbol={symbol}
          range={range}
          geometry={geometry}
          toneColor={toneColor}
          activeIdx={activeIdx}
          onHoverIndex={setHoverIdx}
        />
      ) : (
        <div className={styles["emptyPlot"]} role="status">
          <span>{loading ? `Loading ${range} chart…` : `Chart data unavailable for ${range}`}</span>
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

      <div className={styles["sourceRow"]}>
        <span className={styles["sourceLeft"]}>
          <span>
            Source: {activeData?.source === "geckoterminal" ? "GeckoTerminal" : "Unavailable"}
          </span>
          {activeData?.poolAddress ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Pool:{" "}
                <ExternalLink href={poolHref} title={activeData.poolAddress}>
                  {shortAddress(activeData.poolAddress)}
                </ExternalLink>
              </span>
            </>
          ) : null}
        </span>
        <span className={styles["monoMuted"]}>
          {hasSeries ? `${candles.length} candles` : "No candles"}
        </span>
      </div>
    </section>
  );
}
