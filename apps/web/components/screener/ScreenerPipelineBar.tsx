"use client";

import { formatCompact } from "../../lib/market/catalog";
import type { VerdictCounts } from "./decision-log";
import styles from "./Screener.module.css";
import type { PoolScreenerSummary } from "./screener-types";

export interface ScreenerStatsBarProps {
  readonly summary: PoolScreenerSummary;
  readonly verdictCounts: VerdictCounts;
  readonly loading: boolean;
}

/** Compact single-row summary strip replacing heavy KPI cards and tutorial chrome. */
export function ScreenerStatsBar({ summary, verdictCounts, loading }: ScreenerStatsBarProps) {
  return (
    <section className={styles["statsBar"]} aria-label="Screener summary">
      <span className={styles["statItem"]}>
        <strong className={styles["statVal"]}>{loading ? "…" : summary.count}</strong> pools
      </span>
      <span className={styles["statSep"]} aria-hidden="true" />
      <span className={styles["statItem"]}>
        <strong className={styles["statPos"]}>{verdictCounts.actionable}</strong> actionable
      </span>
      {verdictCounts.avoid > 0 ? (
        <>
          <span className={styles["statSep"]} aria-hidden="true" />
          <span className={styles["statItem"]}>
            <strong className={styles["statNeg"]}>{verdictCounts.avoid}</strong> avoid
          </span>
        </>
      ) : null}
      <span className={styles["statSep"]} aria-hidden="true" />
      <span className={styles["statItem"]}>
        24h vol{" "}
        <strong className={styles["statVal"]}>{formatCompact(summary.totalVolume24hUsd)}</strong>
      </span>
      <span className={styles["statSep"]} aria-hidden="true" />
      <span className={styles["statItem"]}>
        Liq <strong className={styles["statVal"]}>{formatCompact(summary.totalReserveUsd)}</strong>
      </span>
      <span className={styles["statSep"]} aria-hidden="true" />
      <span className={styles["statItem"]}>
        Buy flow{" "}
        <strong className={styles["statVal"]}>
          {summary.avgBuyPressurePct !== null ? `${summary.avgBuyPressurePct}%` : "—"}
        </strong>
      </span>
    </section>
  );
}
