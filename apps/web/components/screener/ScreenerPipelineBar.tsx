"use client";

import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { VerdictCounts } from "./decision-log";
import styles from "./Screener.module.css";
import type { PoolScreenerSummary, ScreenerMode } from "./screener-types";

export interface ScreenerPipelineBarProps {
  readonly mode: ScreenerMode;
  readonly screenedCount: number;
  readonly verdictCounts: VerdictCounts;
  readonly logCount: number;
  readonly alertCount: number;
  readonly onSelectMode: (mode: ScreenerMode) => void;
}

/** Visual 5-stage CoinGecko Trading Screener workflow: Screen -> Checks -> Score -> Log -> Alert. */
export function ScreenerPipelineBar({
  mode,
  screenedCount,
  verdictCounts,
  logCount,
  alertCount,
  onSelectMode,
}: ScreenerPipelineBarProps) {
  const passedGates = Math.max(0, screenedCount - verdictCounts.hardGateFails);
  const steps = [
    {
      num: "1",
      title: "Screen",
      meta: `${screenedCount} pools`,
      active: mode === "pools",
      onClick: () => onSelectMode("pools"),
    },
    {
      num: "2",
      title: "Checks (Hard Gates)",
      meta: `${passedGates} pass · ${verdictCounts.hardGateFails} fail`,
      active: mode === "pools",
      onClick: () => onSelectMode("pools"),
    },
    {
      num: "3",
      title: "Composite Score",
      meta: `${verdictCounts.actionable} actionable · ${verdictCounts.watch} watch`,
      active: mode === "pools",
      onClick: () => onSelectMode("pools"),
    },
    {
      num: "4",
      title: "Decision Log",
      meta: `${logCount} ${logCount === 1 ? "entry" : "entries"}`,
      active: mode === "log",
      onClick: () => onSelectMode("log"),
    },
    {
      num: "5",
      title: "Alert & Execute",
      meta: `${alertCount} ${alertCount === 1 ? "alert" : "alerts"}`,
      active: mode === "log",
      onClick: () => onSelectMode("log"),
    },
  ] as const;

  return (
    <section className={styles["pipelineWrap"]} aria-label="5-stage trading screener pipeline">
      <ol className={styles["pipelineSteps"]}>
        {steps.map((step) => (
          <li key={step.num} className={styles["pipelineItem"]}>
            <button
              type="button"
              className={cx(styles["pipelineStep"], step.active && styles["pipelineStepActive"])}
              onClick={step.onClick}
            >
              <span className={styles["pipelineNum"]}>{step.num}</span>
              <span className={styles["pipelineBody"]}>
                <span className={styles["pipelineTitle"]}>{step.title}</span>
                <span className={styles["pipelineMeta"]}>{step.meta}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className={styles["modelNotice"]}>
        <strong>Pennysia Screener Model (0–100):</strong> Composite score and{" "}
        <code>Actionable / Watch / Avoid</code> verdicts are computed by Pennysia from observed
        CoinGecko metrics — not CoinGecko API fields. Separate thresholds apply to tokenized stocks,
        reviewed blue-chips, and long-tail pools; failing any hard gate forces{" "}
        <strong>Avoid</strong> regardless of score.
      </p>
    </section>
  );
}

/** 4-card live summary KPI grid for the active Solana DEX pool screen. */
export function ScreenerKpiGrid({
  summary,
  verdictCounts,
  loading,
}: {
  readonly summary: PoolScreenerSummary;
  readonly verdictCounts: VerdictCounts;
  readonly loading: boolean;
}) {
  const cards = [
    [
      "Qualifying pools",
      loading ? "…" : String(summary.count),
      `${verdictCounts.actionable} actionable · ${verdictCounts.avoid} avoid`,
    ],
    [
      "Combined 24h volume",
      formatCompact(summary.totalVolume24hUsd),
      "Across matched Solana pools",
    ],
    ["Combined liquidity", formatCompact(summary.totalReserveUsd), "On-chain DEX pool reserves"],
    [
      "Average buy pressure",
      summary.avgBuyPressurePct !== null ? `${summary.avgBuyPressurePct}%` : "—",
      "24h buys vs total swap flow",
    ],
  ] as const;

  return (
    <dl className={styles["kpiGrid"]} aria-label="Screener summary metrics">
      {cards.map(([label, val, note]) => (
        <div key={label} className={styles["kpiCard"]}>
          <dt>{label}</dt>
          <dd className={styles["kpiValue"]}>{val}</dd>
          <dd className={styles["kpiNote"]}>{note}</dd>
        </div>
      ))}
    </dl>
  );
}
