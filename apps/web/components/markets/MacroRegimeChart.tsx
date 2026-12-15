"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { ChangeBadge } from "../visuals/Change";
import { formatDominancePct } from "./intelligence-types";
import styles from "./MacroRegime.module.css";
import { MacroRegimePlot } from "./MacroRegimePlot";
import {
  buildInteractiveMacroPlot,
  buildMacroDays,
  type MacroTimeframe,
} from "./macro-regime-geometry";
import {
  type FearGreedRegime,
  fearGreedRegimeLabel,
  formatFundingHourlyBps,
  fundingRegimeLabel,
  type MacroRegimeWire,
  macroReasonMessage,
} from "./macro-regime-types";

const SUBMARKET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TIMEFRAMES: readonly { readonly id: MacroTimeframe; readonly label: string }[] = [
  { id: "7d", label: "7D" },
  { id: "14d", label: "14D" },
  { id: "30d", label: "30D" },
];
const DEFAULT_PLOT_W = 720;
const DEFAULT_PLOT_H = 220;

export interface MacroRegimeChartProps {
  readonly regime: MacroRegimeWire | null;
  readonly loading: boolean;
}

function classifyFg(value: number | null): FearGreedRegime | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value <= 24) return "extreme_fear";
  if (value <= 44) return "fear";
  if (value <= 55) return "neutral";
  if (value <= 74) return "greed";
  return "extreme_greed";
}

function regimeToneClass(regime: FearGreedRegime | null): string {
  if (regime === "extreme_fear" || regime === "fear") return styles["regimeFear"] ?? "";
  if (regime === "greed" || regime === "extreme_greed") return styles["regimeGreed"] ?? "";
  return styles["regimeNeutral"] ?? "";
}

/**
 * Interactive Macro Cycle Regime terminal panel: timeframe pills (7D/14D/30D), series toggles,
 * live hover crosshair HUD, 1:1 SVG plot with HTML/CSS axes, DeFi pulse, trending categories,
 * and live perps sector funding regimes.
 */
export function MacroRegimeChart({ regime, loading }: MacroRegimeChartProps) {
  const [timeframe, setTimeframe] = useState<MacroTimeframe>("30d");
  const [showMcap, setShowMcap] = useState(true);
  const [showVol, setShowVol] = useState(true);
  const [showFg, setShowFg] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [plotBox, setPlotBox] = useState({ w: DEFAULT_PLOT_W, h: DEFAULT_PLOT_H });

  const handleResize = useCallback((w: number, h: number) => {
    setPlotBox((p) => (Math.abs(p.w - w) < 2 && Math.abs(p.h - h) < 2 ? p : { w, h }));
  }, []);

  const mcapPoints = regime?.marketCap.points ?? [];
  const volumes = regime?.marketCap.volumes ?? [];
  const fgPoints = regime?.fearGreed.points ?? [];
  const hasMcap = mcapPoints.length >= 2;
  const hasVol = volumes.length >= 2;
  const hasFg = fgPoints.length >= 2;
  const hasSeries = hasMcap || hasFg;

  const days = useMemo(
    () => buildMacroDays(mcapPoints, volumes, fgPoints, timeframe),
    [mcapPoints, volumes, fgPoints, timeframe],
  );
  const plot = useMemo(
    () => buildInteractiveMacroPlot(days, plotBox.w, plotBox.h),
    [days, plotBox.w, plotBox.h],
  );

  const activeIdx =
    hoverIdx !== null && plot.points.length > 0
      ? Math.max(0, Math.min(plot.points.length - 1, hoverIdx))
      : null;
  const activePoint =
    activeIdx !== null ? (plot.points[activeIdx] ?? null) : (plot.points.at(-1) ?? null);
  const activeDay = activePoint?.day ?? null;

  const displayMcap = activeDay?.mcapUsd ?? mcapPoints.at(-1)?.value ?? null;
  const displayVol = activeDay?.volumeUsd ?? volumes.at(-1)?.value ?? null;
  const displayFg = activeDay?.fearGreed ?? regime?.fearGreed.latest?.value ?? null;
  const displayRegime =
    activeIdx !== null
      ? classifyFg(displayFg)
      : (regime?.fearGreed.regime ?? classifyFg(displayFg));
  const periodChange =
    timeframe === "30d"
      ? (regime?.marketCap.change30dPct ?? plot.stats.changePct)
      : plot.stats.changePct;

  const defi = regime?.defi ?? null;
  const trendingCats = regime?.trendingCategories ?? [];
  const sectorFunding = (regime?.sectorRotation ?? []).filter((s) => s.perpMarketCount > 0);
  const primaryReason = regime?.marketCap.reason ?? regime?.fearGreed.reason ?? null;

  return (
    <section className={styles["card"]} aria-labelledby="macro-regime-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="macro-regime-heading" className={styles["title"]}>
            Macro cycle regime ({timeframe})
          </h2>
          <span className={styles["hint"]}>Global market cap, volume &amp; sentiment</span>
        </div>

        {hasSeries ? (
          <div className={styles["controlsRow"]}>
            <fieldset className={styles["segGroup"]} aria-label="Chart timeframe">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  aria-pressed={timeframe === tf.id}
                  className={cx(styles["segBtn"], timeframe === tf.id && styles["segBtnActive"])}
                  onClick={() => {
                    setTimeframe(tf.id);
                    setHoverIdx(null);
                  }}
                >
                  {tf.label}
                </button>
              ))}
            </fieldset>

            <fieldset className={styles["seriesGroup"]} aria-label="Visible series">
              {hasMcap ? (
                <button
                  type="button"
                  aria-pressed={showMcap}
                  className={cx(styles["seriesBtn"], showMcap && styles["seriesBtnOn"])}
                  onClick={() => setShowMcap((v) => !v)}
                >
                  <span className={styles["swatchMcap"]} aria-hidden="true" />
                  Cap
                </button>
              ) : null}
              {hasVol ? (
                <button
                  type="button"
                  aria-pressed={showVol}
                  className={cx(styles["seriesBtn"], showVol && styles["seriesBtnOn"])}
                  onClick={() => setShowVol((v) => !v)}
                >
                  <span className={styles["swatchVol"]} aria-hidden="true" />
                  Vol
                </button>
              ) : null}
              {hasFg ? (
                <button
                  type="button"
                  aria-pressed={showFg}
                  className={cx(styles["seriesBtn"], showFg && styles["seriesBtnOn"])}
                  onClick={() => setShowFg((v) => !v)}
                >
                  <span className={styles["swatchFg"]} aria-hidden="true" />
                  F&amp;G
                </button>
              ) : null}
            </fieldset>
          </div>
        ) : null}
      </div>

      {hasSeries ? (
        <dl className={styles["hudRow"]} aria-live="polite">
          <div className={styles["hudCell"]}>
            <dt>{activeIdx !== null ? (activeDay?.dateLabel ?? "Selected") : "Global Cap"}</dt>
            <dd className={styles["hudValRow"]}>
              <span>{formatCompact(displayMcap)}</span>
              {periodChange !== null ? <ChangeBadge value={periodChange} variant="arrow" /> : null}
            </dd>
          </div>
          <div className={styles["hudCell"]}>
            <dt>Fear &amp; Greed</dt>
            <dd>
              {displayFg !== null ? (
                <span className={cx(styles["regimePill"], regimeToneClass(displayRegime))}>
                  F&amp;G {Math.round(displayFg)} · {fearGreedRegimeLabel(displayRegime)}
                </span>
              ) : (
                DASH
              )}
            </dd>
          </div>
          <div className={styles["hudCell"]}>
            <dt>24h Volume</dt>
            <dd>{formatCompact(displayVol)}</dd>
          </div>
          <div className={styles["hudCell"]}>
            <dt>{timeframe.toUpperCase()} Range</dt>
            <dd>
              {plot.stats.mcapLow !== null && plot.stats.mcapHigh !== null
                ? `${formatCompact(plot.stats.mcapLow)} – ${formatCompact(plot.stats.mcapHigh)}`
                : DASH}
            </dd>
          </div>
        </dl>
      ) : null}

      {loading && regime === null ? (
        <p className={styles["tierNotice"]} role="status">
          Loading 30-day macro cycle regime…
        </p>
      ) : hasSeries ? (
        <MacroRegimePlot
          plot={plot}
          showMcap={showMcap}
          showVol={showVol}
          showFg={showFg}
          hasFg={hasFg}
          activeIdx={activeIdx}
          activePoint={activePoint}
          onResize={handleResize}
          onHoverIndex={setHoverIdx}
        />
      ) : (
        <p className={styles["tierNotice"]}>
          {macroReasonMessage(primaryReason, "30-day Macro Cycle & Fear & Greed series")}
        </p>
      )}

      {defi !== null || trendingCats.length > 0 || sectorFunding.length > 0 ? (
        <div className={styles["metaStrip"]}>
          {defi !== null ? (
            <dl className={styles["defiFacts"]} aria-label="DeFi pulse">
              <div className={styles["defiFact"]}>
                <dt>DeFi Cap</dt>
                <dd>{formatCompact(defi.defiMarketCapUsd)}</dd>
              </div>
              <div className={styles["defiFact"]}>
                <dt>DeFi 24h Vol</dt>
                <dd>{formatCompact(defi.tradingVolume24hUsd)}</dd>
              </div>
              <div className={styles["defiFact"]}>
                <dt>DeFi Share</dt>
                <dd>{formatDominancePct(defi.defiDominancePct)}</dd>
              </div>
              <div className={styles["defiFact"]}>
                <dt>Top DeFi</dt>
                <dd>{defi.topCoinName ?? DASH}</dd>
              </div>
            </dl>
          ) : null}

          {trendingCats.length > 0 ? (
            <ul className={styles["trendingCats"]} aria-label="Trending crypto categories">
              {trendingCats.slice(0, 6).map((cat) => {
                const href = SUBMARKET_SLUG_RE.test(cat.id)
                  ? `/markets?scope=global&submarket=${encodeURIComponent(cat.id)}`
                  : "/explore?tab=bundles";
                return (
                  <li key={cat.id}>
                    <Link href={href} className={styles["catPill"]}>
                      <span>{cat.name}</span>
                      <ChangeBadge value={cat.change24hPct} variant="arrow" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {sectorFunding.length > 0 ? (
            <div className={styles["fundingStrip"]}>
              <span className={styles["fundingLabel"]}>Perps funding</span>
              {sectorFunding.slice(0, 4).map((s) => (
                <span key={s.categoryId} className={styles["fundingChip"]}>
                  <span className={styles["fundingCat"]}>{s.label}</span>
                  <span>{formatFundingHourlyBps(s.avgFundingHourlyBps)}</span>
                  <span className={styles["fundingRegime"]}>
                    {fundingRegimeLabel(s.fundingRegime)}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
