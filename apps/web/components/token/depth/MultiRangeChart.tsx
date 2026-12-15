"use client";

/**
 * Interactive pure-SVG multi-timeframe, multi-series chart (`1H | 1D | 1W | 1M | 1Y | All`) with
 * canonical CoinGecko price series, toggleable overlays (Price + Volume ON by default; Market cap,
 * Holders, Circulation, Liquidity, Traders), Dot-matrix / Candlestick modes, range preloading, and
 * toggleable live `TokenOrderbook` split-pane (default closed).
 */

import { useCallback, useMemo, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import type { MarketCalendarEventWire } from "../../markets/calendar-model";
import { ChartEventPopover, ChartEventsBar } from "./ChartEventMarkers";
import { ChartOverlayToggles } from "./ChartOverlayToggles";
import { ChartToolbar, RANGE_LABELS } from "./ChartToolbar";
import { ChartWidgetEmbed } from "./ChartWidgetEmbed";
import { projectChartEventClusters, useTokenChartEvents } from "./chart-events";
import { buildCandleGeometry, buildOverlayGeometry, PAD_LEFT, PLOT_W } from "./chart-geometry";
import { overlayPointsOf, type ToggleId, VOLUME_LIFT } from "./chart-overlays";
import styles from "./Depth.module.css";
import { MultiRangeChartPlot } from "./MultiRangeChartPlot";
import {
  type ChartScope,
  type ScopedTokenChartResponse,
  useScopedChartData,
} from "./MultiRangeChartScope";
import { TokenOrderbook } from "./TokenOrderbook";
import type { ChartEngine, ChartMode, ChartRange, OrderbookResponse } from "./types";
import { buildPlotCandles, useChartEnginePref, useChartOverlayPrefs } from "./useChartData";
import {
  buildChartToggles,
  resolveChartSourceLabel,
  useSmartMoneyEntry,
} from "./useSmartMoneyEntry";

export { buildCandleGeometry };

export interface MultiRangeChartProps {
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly defaultRange?: ChartRange | undefined;
  readonly defaultEngine?: ChartEngine | undefined;
  readonly defaultScope?: ChartScope | undefined;
  readonly initialData?: ScopedTokenChartResponse | null | undefined;
  readonly initialEvents?: readonly MarketCalendarEventWire[] | undefined;
  readonly initialOrderbook?: OrderbookResponse | null | undefined;
  readonly initialSmartMoneyEntryUsd?: number | null | undefined;
  readonly defaultSmartMoneyOn?: boolean | undefined;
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
  defaultScope = "pool",
  initialData = null,
  initialEvents,
  initialOrderbook = null,
  initialSmartMoneyEntryUsd,
  defaultSmartMoneyOn = false,
  defaultOrderbookOpen = false,
  orderbookOpen: controlledOrderbookOpen,
  onToggleOrderbook,
  className,
}: MultiRangeChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [scope, setScope] = useState<ChartScope>(defaultScope);
  const [mode, setMode] = useState<ChartMode>("dots");
  const [localOrderbookOpen, setLocalOrderbookOpen] = useState<boolean>(defaultOrderbookOpen);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [eventsOn, setEventsOn] = useState<boolean>(true);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const tokenEvents = useTokenChartEvents(mint, initialEvents);
  const externalOrderbook = onToggleOrderbook !== undefined;
  const orderbookOpen = controlledOrderbookOpen ?? localOrderbookOpen;
  const handleToggleOrderbook = onToggleOrderbook ?? (() => setLocalOrderbookOpen((prev) => !prev));

  const data = useScopedChartData(mint, range, scope, initialData);
  const { activeData, loading, error, previewRange, retry, resetRetry } = data;
  const { engine, setEngine } = useChartEnginePref(defaultEngine);
  const { priceOn, activeOverlays, toggle } = useChartOverlayPrefs();
  const smartMoney = useSmartMoneyEntry(mint, initialSmartMoneyEntryUsd, defaultSmartMoneyOn);
  const handleToggle = useCallback(
    (id: ToggleId, checked: boolean) => {
      if (id === "smartMoney") smartMoney.setChecked(checked);
      else toggle(id, checked);
    },
    [smartMoney, toggle],
  );
  const selectRange = useCallback(
    (next: ChartRange) => {
      setRange(next);
      setHoverIdx(null);
      setSelectedEventId(null);
      resetRetry();
    },
    [resetRetry],
  );
  const selectScope = useCallback(
    (next: ChartScope) => {
      setScope(next);
      setHoverIdx(null);
      resetRetry();
    },
    [resetRetry],
  );

  const candles = useMemo(
    () => buildPlotCandles(activeData, mode, currentPriceUsd),
    [activeData, mode, currentPriceUsd],
  );
  const hasSeries = candles.length >= 2;
  const volumePoints = useMemo(() => overlayPointsOf(activeData?.overlays, "volume"), [activeData]);
  const volumePeriodMs = activeData?.overlays?.volumePeriodMs ?? null;
  const volumeOn = activeOverlays.includes("volume");
  const willDrawVolume =
    hasSeries && volumeOn && volumePoints.length >= 2 && (volumePeriodMs ?? 0) > 0;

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

  const eventClusters = useMemo(() => {
    if (!eventsOn || geometry === null || tokenEvents.length === 0) return [];
    const pts = geometry.points.map((p) => ({ t: p.candle.t, x: p.x, y: p.y }));
    return projectChartEventClusters(tokenEvents, pts, PAD_LEFT, PAD_LEFT + PLOT_W);
  }, [eventsOn, geometry, tokenEvents]);
  const selectedEventIdx =
    selectedEventId === null ? -1 : eventClusters.findIndex((c) => c.id === selectedEventId);

  const baseOpen = candles[0]?.o ?? candles[0]?.c ?? null;
  const latestClose = candles[candles.length - 1]?.c ?? null;
  const rangeUp = baseOpen === null || latestClose === null || latestClose >= baseOpen;
  const toneColor = rangeUp ? "var(--chart-up)" : "var(--chart-down)";
  const hasLineOverlays = overlayGeom.lines.length > 0;
  const anythingSelected = priceOn || activeOverlays.length > 0;

  const toggles = buildChartToggles({
    priceOn,
    hasLineOverlays,
    rangeUp,
    activeOverlays,
    notes: overlayGeom.notes,
    smartMoney,
  });

  const sourceLabel = resolveChartSourceLabel(activeData, mode);

  return (
    <section className={cx(styles["chartSection"], className)} aria-label={`${symbol} price chart`}>
      <ChartToolbar
        symbol={symbol}
        range={range}
        engine={engine}
        mode={mode}
        scope={scope}
        effectiveScope={data.effectiveScope}
        scopeFallbackReason={data.scopeFallbackReason}
        orderbookOpen={orderbookOpen}
        onRangeChange={selectRange}
        onPreviewRange={previewRange}
        onScopeChange={selectScope}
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
          {engine === "tradingview" || engine === "geckoterminal" ? (
            <ChartWidgetEmbed
              engine={engine}
              mint={mint}
              symbol={symbol}
              range={range}
              poolAddress={activeData?.poolAddress ?? null}
              onSwitchEngine={setEngine}
            />
          ) : geometry !== null ? (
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
                eventClusters={eventClusters}
                selectedEventId={selectedEventId}
                onSelectEvent={(c) => setSelectedEventId((cur) => (cur === c.id ? null : c.id))}
                smartMoneyAvgEntryUsd={smartMoney.activeEntryUsd}
                currentPriceUsd={currentPriceUsd}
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
        <>
          {selectedEventIdx >= 0 ? (
            <ChartEventPopover
              symbol={symbol}
              clusters={eventClusters}
              selectedIndex={selectedEventIdx}
              onSelectIndex={(i) => setSelectedEventId(eventClusters[i]?.id ?? null)}
              onClose={() => setSelectedEventId(null)}
            />
          ) : null}
          <ChartEventsBar
            totalEvents={tokenEvents.length}
            visibleClusters={eventClusters.length}
            eventsOn={eventsOn}
            range={range}
            onToggle={() => {
              setEventsOn((prev) => !prev);
              setSelectedEventId(null);
            }}
            onExpandRange={() => selectRange("1W")}
          />
          <ChartOverlayToggles
            toggles={toggles}
            onChange={handleToggle}
            sourceLabel={sourceLabel}
            volumeSource={
              overlayGeom.volumeBars.length > 0
                ? (activeData?.overlays?.volumeSource ?? null)
                : null
            }
            poolAddress={activeData?.poolAddress ?? null}
          />
        </>
      ) : null}
    </section>
  );
}
