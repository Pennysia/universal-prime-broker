"use client";

/**
 * Interactive pure-SVG multi-timeframe, multi-series chart (`1H | 1D | 1W | 1M | 1Y | All`) with
 * canonical CoinGecko price series, toggleable overlays (Price + Volume ON by default; Market cap,
 * Holders, Circulation, Liquidity, Traders), Dot-matrix / Candlestick modes, range preloading, and
 * toggleable live `TokenOrderbook` split-pane (default closed).
 */

import { useCallback, useMemo, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import { ChartOverlayToggles, type OverlayToggleItem } from "./ChartOverlayToggles";
import { ChartToolbar, RANGE_LABELS } from "./ChartToolbar";
import { buildCandleGeometry, buildOverlayGeometry } from "./chart-geometry";
import { OVERLAYS, overlayPointsOf, VOLUME_LIFT } from "./chart-overlays";
import styles from "./Depth.module.css";
import { MultiRangeChartPlot } from "./MultiRangeChartPlot";
import { TokenOrderbook } from "./TokenOrderbook";
import { TradingViewChart } from "./TradingViewChart";
import type {
  ChartEngine,
  ChartMode,
  ChartRange,
  OrderbookResponse,
  TokenChartResponse,
} from "./types";
import {
  buildPlotCandles,
  useChartData,
  useChartEnginePref,
  useChartOverlayPrefs,
} from "./useChartData";

export { buildCandleGeometry };

export interface MultiRangeChartProps {
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly defaultRange?: ChartRange | undefined;
  readonly defaultEngine?: ChartEngine | undefined;
  readonly initialData?: TokenChartResponse | null | undefined;
  readonly initialOrderbook?: OrderbookResponse | null | undefined;
  readonly defaultOrderbookOpen?: boolean | undefined;
  readonly orderbookOpen?: boolean | undefined;
  readonly onToggleOrderbook?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export function MultiRangeChart({
  mint,
  symbol,
  currentPriceUsd = null,
  defaultRange = "1D",
  defaultEngine = "pennysia",
  initialData = null,
  initialOrderbook = null,
  defaultOrderbookOpen = false,
  orderbookOpen: controlledOrderbookOpen,
  onToggleOrderbook,
  className,
}: MultiRangeChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [mode, setMode] = useState<ChartMode>("dots");
  const [localOrderbookOpen, setLocalOrderbookOpen] = useState<boolean>(defaultOrderbookOpen);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const externalOrderbook = onToggleOrderbook !== undefined;
  const orderbookOpen = controlledOrderbookOpen ?? localOrderbookOpen;
  const handleToggleOrderbook = onToggleOrderbook ?? (() => setLocalOrderbookOpen((prev) => !prev));

  const { activeData, loading, error, previewRange, retry, resetRetry } = useChartData(
    mint,
    range,
    initialData,
  );
  const { engine, setEngine } = useChartEnginePref(defaultEngine);
  const { priceOn, activeOverlays, toggle } = useChartOverlayPrefs();

  const selectRange = useCallback(
    (next: ChartRange) => {
      setRange(next);
      setHoverIdx(null);
      resetRetry();
    },
    [resetRetry],
  );

  const candles = useMemo(
    () => buildPlotCandles(activeData, mode, currentPriceUsd),
    [activeData, mode, currentPriceUsd],
  );
  const tvCandles = useMemo(() => {
    const raw = buildPlotCandles(activeData, "candles", currentPriceUsd);
    return raw.length >= 2 ? raw : buildPlotCandles(activeData, "dots", currentPriceUsd);
  }, [activeData, currentPriceUsd]);
  const hasSeries = engine === "tradingview" ? tvCandles.length >= 2 : candles.length >= 2;
  const volumePoints = useMemo(() => overlayPointsOf(activeData?.overlays, "volume"), [activeData]);
  const volumePeriodMs = activeData?.overlays?.volumePeriodMs ?? null;
  const volumeOn = activeOverlays.includes("volume");
  const willDrawVolume =
    hasSeries &&
    volumeOn &&
    volumePoints.length >= 2 &&
    volumePeriodMs !== null &&
    volumePeriodMs > 0;

  const geometry = useMemo(
    () =>
      hasSeries
        ? buildCandleGeometry(candles, mode === "candles", willDrawVolume ? VOLUME_LIFT : 0)
        : null,
    [candles, hasSeries, mode, willDrawVolume],
  );

  const overlayGeom = useMemo(
    () =>
      geometry !== null
        ? buildOverlayGeometry(
            geometry,
            range,
            activeOverlays,
            activeData?.overlays,
            activeData?.marketCapSeries,
          )
        : { volumeBars: [], lines: [], notes: {} },
    [geometry, range, activeOverlays, activeData],
  );

  const baseOpen = candles[0]?.o ?? candles[0]?.c ?? null;
  const latestClose = candles[candles.length - 1]?.c ?? null;
  const rangeUp = baseOpen === null || latestClose === null || latestClose >= baseOpen;
  const toneColor = rangeUp ? "var(--chart-up)" : "var(--chart-down)";
  const hasLineOverlays = overlayGeom.lines.length > 0;
  const anythingSelected = priceOn || activeOverlays.length > 0;

  const toggles: OverlayToggleItem[] = [
    {
      id: "price",
      label: "Price",
      about: "Token price in USD (CoinGecko canonical series in Dot mode, pool OHLCV in Candles).",
      checked: priceOn,
      note: null,
      swatch: hasLineOverlays ? "price" : rangeUp ? "up" : "down",
    },
    ...OVERLAYS.map((def) => ({
      id: def.id,
      label: def.label,
      about: def.about,
      checked: activeOverlays.includes(def.id),
      note: overlayGeom.notes[def.id] ?? null,
    })),
  ];

  const sourceLabel =
    activeData?.priceSeries && activeData.priceSeries.length >= 2 && mode === "dots"
      ? "CoinGecko"
      : activeData?.source === "geckoterminal"
        ? "GeckoTerminal"
        : activeData?.source === "coingecko"
          ? "CoinGecko"
          : "Unavailable";

  return (
    <section className={cx(styles["chartSection"], className)} aria-label={`${symbol} price chart`}>
      <ChartToolbar
        symbol={symbol}
        range={range}
        engine={engine}
        mode={mode}
        orderbookOpen={orderbookOpen}
        onRangeChange={selectRange}
        onPreviewRange={previewRange}
        onEngineChange={setEngine}
        onModeChange={setMode}
        onToggleOrderbook={handleToggleOrderbook}
      />

      <div
        className={cx(
          styles["chartSplit"],
          !externalOrderbook && orderbookOpen && styles["chartSplitOpen"],
        )}
      >
        <div className={styles["chartMain"]}>
          {engine === "tradingview" && tvCandles.length >= 2 ? (
            <TradingViewChart
              symbol={symbol}
              range={range}
              candles={tvCandles}
              volumePoints={volumePoints}
              volumePeriodMs={volumePeriodMs}
            />
          ) : engine === "pennysia" && geometry !== null ? (
            anythingSelected ? (
              <MultiRangeChartPlot
                symbol={symbol}
                range={range}
                mode={mode}
                priceOn={priceOn}
                geometry={geometry}
                overlays={overlayGeom}
                volumePoints={volumePoints}
                volumePeriodMs={volumePeriodMs}
                volumeOn={volumeOn}
                toneColor={toneColor}
                activeIdx={hoverIdx !== null && hoverIdx < candles.length ? hoverIdx : null}
                onHoverIndex={setHoverIdx}
              />
            ) : (
              <div className={styles["emptyPlot"]} role="status">
                <span>Tick a series to draw it.</span>
              </div>
            )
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
                <button type="button" className={styles["retryBtn"]} onClick={retry}>
                  Retry
                </button>
              ) : null}
            </div>
          )}
        </div>

        {!externalOrderbook ? (
          <TokenOrderbook
            mint={mint}
            symbol={symbol}
            open={orderbookOpen}
            initialData={initialOrderbook}
          />
        ) : null}
      </div>

      {engine === "pennysia" ? (
        <ChartOverlayToggles
          toggles={toggles}
          onChange={toggle}
          sourceLabel={sourceLabel}
          volumeSource={
            overlayGeom.volumeBars.length > 0 ? (activeData?.overlays?.volumeSource ?? null) : null
          }
          poolAddress={activeData?.poolAddress ?? null}
        />
      ) : null}
    </section>
  );
}
