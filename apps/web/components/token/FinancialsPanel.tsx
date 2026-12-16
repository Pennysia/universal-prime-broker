"use client";

import { DASH } from "@upb/core/format";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { SkeletonStatGrid } from "../ui/Skeleton";
import { ChangeBadge } from "../visuals/Change";
import {
  buildFinancialsPolyline,
  FINANCIALS_RANGES,
  type FinancialsRangeId,
  formatUtcFullDate,
  formatUtcShortDate,
  type TokenFundamentalsWire,
  useTokenFundamentals,
} from "./fundamentals-client";
import styles from "./TokenFundamentals.module.css";

export interface FinancialsPanelProps {
  readonly tokenKey: string;
  readonly symbol: string;
  readonly name: string;
  readonly initialFundamentals?: TokenFundamentalsWire | null;
}

const W = 720;
const H = 248;
const PAD = { top: 14, right: 56, bottom: 26, left: 8 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

/**
 * Financials tab on `/t/[symbol]`: 24h Fees, 24h Revenue, 24h % changes, and an interactive
 * pure-SVG 1M / 3M / 6M / 1Y / Max Fees & Revenue chart powered by DefiLlama's public API.
 */
export function FinancialsPanel({
  tokenKey,
  symbol,
  name,
  initialFundamentals,
}: FinancialsPanelProps) {
  const { data, loading } = useTokenFundamentals(tokenKey, initialFundamentals);
  const [range, setRange] = useState<FinancialsRangeId>("3M");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const fin = data?.financials ?? null;

  const visible = useMemo(() => {
    const series = fin?.series ?? [];
    if (series.length === 0) return [];
    const cfg = FINANCIALS_RANGES.find((r) => r.id === range);
    if (cfg?.days === null || cfg === undefined) return series;
    const lastTs = series.at(-1)?.ts ?? 0;
    const cutoff = lastTs - cfg.days * 86_400_000;
    const sliced = series.filter((pt) => pt.ts >= cutoff);
    return sliced.length >= 2 ? sliced : series;
  }, [fin?.series, range]);

  const { maxVal, feesLine, revLine, yTicks, xTicks } = useMemo(() => {
    let peak = 0;
    for (const pt of visible) {
      if (pt.feesUsd !== null && pt.feesUsd > peak) peak = pt.feesUsd;
      if (pt.revenueUsd !== null && pt.revenueUsd > peak) peak = pt.revenueUsd;
    }
    const ceiling = peak > 0 ? peak * 1.08 : 1;
    const yArr = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
      val: ceiling * frac,
      y: PAD.top + PLOT_H - frac * PLOT_H,
    }));
    const xCount = Math.min(5, visible.length);
    const xArr: { label: string; x: number }[] = [];
    if (xCount >= 2) {
      const span = visible.length - 1;
      for (let i = 0; i < xCount; i += 1) {
        const idx = Math.round((i / (xCount - 1)) * span);
        const pt = visible[idx];
        if (pt === undefined) continue;
        xArr.push({ label: formatUtcShortDate(pt.ts), x: PAD.left + (idx / span) * PLOT_W });
      }
    }
    const box = { padLeft: PAD.left, padTop: PAD.top, plotW: PLOT_W, plotH: PLOT_H };
    return {
      maxVal: ceiling,
      feesLine: buildFinancialsPolyline(visible, (p) => p.feesUsd, ceiling, box),
      revLine: buildFinancialsPolyline(visible, (p) => p.revenueUsd, ceiling, box),
      yTicks: yArr,
      xTicks: xArr,
    };
  }, [visible]);

  if (loading && fin === null) {
    return (
      <div className={styles["stack"]} aria-busy="true">
        <SkeletonStatGrid count={2} label={`Loading ${symbol} protocol fees & revenue…`} />
      </div>
    );
  }

  if (fin === null) {
    return (
      <div className={styles["stack"]}>
        <p className={styles["empty"]}>
          Protocol fees and revenue metrics are not published for {name} ({symbol}).
        </p>
      </div>
    );
  }

  const activePoint =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visible.length
      ? (visible[hoverIdx] ?? null)
      : (visible.at(-1) ?? null);
  const activeX =
    hoverIdx !== null && visible.length > 1
      ? PAD.left + (hoverIdx / (visible.length - 1)) * PLOT_W
      : null;

  return (
    <div className={styles["stack"]}>
      <div className={styles["kpiGrid"]}>
        <section className={styles["kpiCard"]} aria-label="24h protocol fees">
          <span className={styles["kpiVal"]}>{formatUsd(fin.fees24hUsd)}</span>
          <div className={styles["kpiMetaRow"]}>
            <span>24h Fees</span>
            <ChangeBadge value={fin.feesChange1dPct} variant="arrow" />
          </div>
          {fin.fees7dUsd !== null || fin.fees30dUsd !== null ? (
            <span className={styles["kpiSub"]}>
              7d {formatCompact(fin.fees7dUsd)} · 30d {formatCompact(fin.fees30dUsd)}
            </span>
          ) : null}
        </section>

        <section className={styles["kpiCard"]} aria-label="24h protocol revenue">
          <span className={styles["kpiVal"]}>{formatUsd(fin.revenue24hUsd)}</span>
          <div className={styles["kpiMetaRow"]}>
            <span>24h Revenue</span>
            <ChangeBadge value={fin.revenueChange1dPct} variant="arrow" />
          </div>
          {fin.revenue7dUsd !== null || fin.revenue30dUsd !== null ? (
            <span className={styles["kpiSub"]}>
              7d {formatCompact(fin.revenue7dUsd)} · 30d {formatCompact(fin.revenue30dUsd)}
            </span>
          ) : null}
        </section>
      </div>

      {visible.length >= 2 ? (
        <section className={styles["card"]} aria-labelledby="fin-chart-heading">
          <div className={styles["cardHead"]}>
            <div className={styles["titleGroup"]}>
              <h3 id="fin-chart-heading" className={styles["title"]}>
                {symbol} Fees &amp; Revenue
              </h3>
              {fin.category !== null ? (
                <span className={styles["pill"]}>{fin.category}</span>
              ) : null}
            </div>
            <fieldset className={styles["rangeBar"]} aria-label="Financials chart range">
              {FINANCIALS_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={range === r.id}
                  className={cx(styles["rangeBtn"], range === r.id && styles["rangeBtnOn"])}
                  onClick={() => {
                    setRange(r.id);
                    setHoverIdx(null);
                  }}
                >
                  {r.id}
                </button>
              ))}
            </fieldset>
          </div>

          {activePoint !== null ? (
            <div className={styles["chartReadout"]}>
              <span>{formatUtcFullDate(activePoint.ts)}</span>
              <span>
                Fees{" "}
                <strong className={styles["chartReadoutStrong"]}>
                  {formatUsd(activePoint.feesUsd)}
                </strong>
              </span>
              <span>
                Revenue{" "}
                <strong className={styles["chartReadoutStrong"]}>
                  {formatUsd(activePoint.revenueUsd)}
                </strong>
              </span>
            </div>
          ) : null}

          <svg
            className={styles["chartSvg"]}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${symbol} daily fees and revenue chart (${range})`}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const plotLeftPx = (PAD.left / W) * rect.width;
              const plotWidthPx = (PLOT_W / W) * rect.width;
              const ratio = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left - plotLeftPx) / plotWidthPx),
              );
              setHoverIdx(Math.round(ratio * (visible.length - 1)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {yTicks.map((tick) => (
              <g key={tick.y}>
                <line
                  x1={PAD.left}
                  y1={tick.y}
                  x2={W - PAD.right}
                  y2={tick.y}
                  className={styles["gridLine"]}
                />
                <text x={W - PAD.right + 6} y={tick.y + 4} className={styles["axisText"]}>
                  {tick.val <= 0 ? "$0" : formatCompact(tick.val)}
                </text>
              </g>
            ))}

            {feesLine !== "" ? <polyline points={feesLine} className={styles["lineFees"]} /> : null}
            {revLine !== "" ? <polyline points={revLine} className={styles["lineRev"]} /> : null}

            {activeX !== null && activePoint !== null ? (
              <g>
                <line
                  x1={activeX}
                  y1={PAD.top}
                  x2={activeX}
                  y2={PAD.top + PLOT_H}
                  className={styles["crosshair"]}
                />
                {activePoint.feesUsd !== null ? (
                  <circle
                    cx={activeX}
                    cy={PAD.top + PLOT_H - (activePoint.feesUsd / maxVal) * PLOT_H}
                    r={4}
                    className={styles["dotFees"]}
                  />
                ) : null}
                {activePoint.revenueUsd !== null ? (
                  <circle
                    cx={activeX}
                    cy={PAD.top + PLOT_H - (activePoint.revenueUsd / maxVal) * PLOT_H}
                    r={4}
                    className={styles["dotRev"]}
                  />
                ) : null}
              </g>
            ) : null}

            {xTicks.map((tick) => (
              <text
                key={`${tick.label}-${tick.x}`}
                x={tick.x}
                y={H - 6}
                textAnchor="middle"
                className={styles["axisText"]}
              >
                {tick.label}
              </text>
            ))}
          </svg>

          <div className={styles["chartLegend"]}>
            <div className={styles["chartLegendItems"]}>
              <span className={styles["legendSwatch"]}>
                <span className={styles["swatchFees"]} />
                Fees
              </span>
              <span className={styles["legendSwatch"]}>
                <span className={styles["swatchRev"]} />
                Revenue
              </span>
            </div>
            <span>Data via DefiLlama · missing days shown as {DASH}</span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
