"use client";

/**
 * 4-Band Holder Distribution SVG bar (`Top 10` / `11-20` / `21-40` / `Rest`), RugCheck LP lock %,
 * and 7d / 30d Holder Count SVG Trend Chart for the `/t/[symbol]` Holders tab.
 */

import { useId, useMemo } from "react";
import type { HolderDistribution, HoldersChartWire } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { SkeletonTable } from "../ui/Skeleton";
import {
  buildHolderBandSegments,
  buildHolderTrendGeometry,
  formatCompactCount,
  formatShortUtcDate,
  formatSignedPct,
  HOLDER_TREND_H,
  HOLDER_TREND_W,
} from "./TokenSmartMoneyMath";
import styles from "./TokenSmartMoneyPanel.module.css";

const BAND_BAR_W = 600;
const BAND_BAR_H = 12;

const DOT_CLASS: Readonly<Record<string, string>> = {
  top10: "dotTop10",
  next10: "dotNext10",
  next20: "dotNext20",
  rest: "dotRest",
};

export interface TokenSmartMoneyHoldersCardProps {
  readonly symbol: string;
  readonly days: "7" | "30";
  readonly onDaysChange: (next: "7" | "30") => void;
  readonly distribution: HolderDistribution | null;
  readonly holdersCount: number | null;
  readonly lpLockedPct: number | null;
  readonly holdersChart: HoldersChartWire | null;
  readonly holdersChartReason: string | null;
  readonly loading: boolean;
}

export function TokenSmartMoneyHoldersCard({
  symbol,
  days,
  onDaysChange,
  distribution,
  holdersCount,
  lpLockedPct,
  holdersChart,
  holdersChartReason,
  loading,
}: TokenSmartMoneyHoldersCardProps) {
  const clipId = useId();
  const gradId = useId();
  const bands = useMemo(() => buildHolderBandSegments(distribution, BAND_BAR_W), [distribution]);
  const trend = useMemo(
    () => buildHolderTrendGeometry(holdersChart?.points ?? null),
    [holdersChart],
  );
  const changePct = holdersChart?.changePct ?? null;
  const isDown = changePct !== null && changePct < 0;
  const trendColor = isDown ? "var(--chart-down)" : "var(--chart-up)";
  const latestHolders = holdersChart?.latestCount ?? holdersCount;

  return (
    <section
      className={styles["card"]}
      aria-labelledby="pd-holder-conviction-title"
      aria-busy={loading}
    >
      <div className={styles["head"]}>
        <div className={styles["titleRow"]}>
          <h3 id="pd-holder-conviction-title" className={styles["title"]}>
            Holder conviction &amp; distribution
          </h3>
          <span className={styles["badge"]}>CoinGecko Onchain</span>
        </div>
        <div className={styles["pills"]}>
          {latestHolders !== null ? (
            <span className={styles["pill"]}>{formatCompactCount(latestHolders)} holders</span>
          ) : null}
          {lpLockedPct !== null && Number.isFinite(lpLockedPct) ? (
            <span className={cx(styles["pill"], styles["pillSafe"])}>
              RugCheck LP locked {lpLockedPct.toFixed(1)}%
            </span>
          ) : null}
        </div>
      </div>

      {loading ? (
        <SkeletonTable
          rows={4}
          label={`Loading ${symbol} holder distribution and ${days}d conviction trend…`}
          compact
        />
      ) : (
        <>
          <div className={styles["bandBlock"]}>
            <p className={styles["subLabel"]}>4-Band Holder Distribution</p>
            {bands !== null ? (
              <>
                <svg
                  className={styles["bandSvg"]}
                  viewBox={`0 0 ${BAND_BAR_W} ${BAND_BAR_H}`}
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`${symbol} 4-band holder distribution`}
                >
                  <defs>
                    <clipPath id={clipId}>
                      <rect x={0} y={0} width={BAND_BAR_W} height={BAND_BAR_H} rx={6} ry={6} />
                    </clipPath>
                  </defs>
                  <g clipPath={`url(#${clipId})`}>
                    <rect
                      x={0}
                      y={0}
                      width={BAND_BAR_W}
                      height={BAND_BAR_H}
                      fill="var(--surface-raised)"
                    />
                    {bands.map((seg) =>
                      seg.width > 0 ? (
                        <rect
                          key={seg.id}
                          x={seg.x}
                          y={0}
                          width={seg.width}
                          height={BAND_BAR_H}
                          fill={seg.fill}
                        >
                          <title>
                            {seg.label}: {seg.pct !== null ? `${seg.pct.toFixed(1)}%` : "—"}
                          </title>
                        </rect>
                      ) : null,
                    )}
                  </g>
                </svg>
                <div className={styles["bandLegend"]}>
                  {bands.map((seg) => (
                    <span key={seg.id} className={styles["legendItem"]}>
                      <span
                        className={cx(styles["legendDot"], styles[DOT_CLASS[seg.id] ?? ""])}
                        aria-hidden="true"
                      />
                      <span>
                        {seg.label}: {seg.pct !== null ? `${seg.pct.toFixed(1)}%` : "—"}
                      </span>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <p className={styles["empty"]} role="status">
                4-band holder distribution unavailable for {symbol}.
              </p>
            )}
          </div>

          <div className={styles["trendSection"]}>
            <div className={styles["trendHead"]}>
              <div className={styles["trendStats"]}>
                <span className={styles["subLabel"]}>{days}d Holder Count Trend</span>
                {holdersChart?.latestCount !== null && holdersChart?.latestCount !== undefined ? (
                  <span className={styles["trendCount"]}>
                    {holdersChart.latestCount.toLocaleString("en-US")}
                  </span>
                ) : null}
                {changePct !== null ? (
                  <span
                    className={cx(styles["pill"], isDown ? styles["pillNeg"] : styles["pillPos"])}
                  >
                    {formatSignedPct(changePct)} ({days}d)
                  </span>
                ) : null}
              </div>

              <fieldset className={styles["daysToggle"]} aria-label="Holder trend window">
                {(["7", "30"] as const).map((windowDays) => (
                  <button
                    key={windowDays}
                    type="button"
                    aria-pressed={days === windowDays}
                    className={cx(
                      styles["daysBtn"],
                      days === windowDays && styles["daysBtnActive"],
                    )}
                    onClick={() => onDaysChange(windowDays)}
                  >
                    {windowDays}D
                  </button>
                ))}
              </fieldset>
            </div>

            {trend !== null ? (
              <svg
                className={styles["trendSvg"]}
                viewBox={`0 0 ${HOLDER_TREND_W} ${HOLDER_TREND_H}`}
                role="img"
                aria-label={`${symbol} ${days}-day holder count trend chart`}
              >
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={trendColor} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={trendColor} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <path d={trend.areaPath} fill={`url(#${gradId})`} />
                <polyline
                  points={trend.polyline}
                  fill="none"
                  stroke={trendColor}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={trend.lastX} cy={trend.lastY} r={3.5} fill={trendColor} />
                <text
                  x={HOLDER_TREND_W - 4}
                  y={18}
                  textAnchor="end"
                  className={styles["trendAxis"]}
                >
                  {formatCompactCount(trend.maxCount)}
                </text>
                <text
                  x={HOLDER_TREND_W - 4}
                  y={trend.baseY}
                  textAnchor="end"
                  className={styles["trendAxis"]}
                >
                  {formatCompactCount(trend.minCount)}
                </text>
                <text
                  x={10}
                  y={HOLDER_TREND_H - 5}
                  textAnchor="start"
                  className={styles["trendAxis"]}
                >
                  {formatShortUtcDate(trend.startTs)}
                </text>
                <text
                  x={HOLDER_TREND_W - 56}
                  y={HOLDER_TREND_H - 5}
                  textAnchor="end"
                  className={styles["trendAxis"]}
                >
                  {formatShortUtcDate(trend.endTs)}
                </text>
              </svg>
            ) : (
              <p className={styles["empty"]} role="status">
                {days}d holder history unavailable for {symbol}
                {holdersChartReason ? ` (${holdersChartReason})` : ""} — requires CoinGecko Analyst
                Pro tier.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
