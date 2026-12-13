"use client";

import Link from "next/link";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { type DecisionLogEntry, profileLabel, verdictLabel } from "./decision-log";
import styles from "./Screener.module.css";

export interface ScreenerDecisionLogRowProps {
  readonly entry: DecisionLogEntry;
  readonly saved: boolean;
  readonly hasAlert: boolean;
  readonly onToggleBookmark: (mint: string) => void;
  readonly onOpenAlert: (entry: DecisionLogEntry) => void;
}

function verdictPillClass(verdict: DecisionLogEntry["evaluation"]["verdict"]): string {
  if (verdict === "actionable") return styles["verdictActionable"] ?? "";
  if (verdict === "watch") return styles["verdictWatch"] ?? "";
  return styles["verdictAvoid"] ?? "";
}

function formatUtcTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 19)} UTC`;
}

/** Single row of the interactive Stage 4 Decision Log table with Stage 5 action controls. */
export function ScreenerDecisionLogRow({
  entry,
  saved,
  hasAlert,
  onToggleBookmark,
  onOpenAlert,
}: ScreenerDecisionLogRowProps) {
  const ev = entry.evaluation;
  const tradeKey = entry.reviewedSymbol ?? entry.baseTokenMint;
  const tradeHref = tradeKey !== null ? tokenPath(tradeKey) : null;
  const bd = ev.breakdown;

  return (
    <tr>
      <td>
        <div className={styles["verdictCell"]}>
          <span className={cx(styles["verdictPill"], verdictPillClass(ev.verdict))}>
            {verdictLabel(ev.verdict)}
          </span>
          {ev.hardGateFailed ? <span className={styles["gateFailTag"]}>Hard gate</span> : null}
        </div>
      </td>
      <td>
        <div className={styles["pairCell"]}>
          <time dateTime={new Date(entry.timestampMs).toISOString()} className={styles["timeMono"]}>
            {formatUtcTime(entry.timestampMs)}
          </time>
          <span className={styles["subMeta"]}>
            {entry.stage === "risk_check" ? "Risk check" : "Screen"}
          </span>
        </div>
      </td>
      <td>
        <div className={styles["pairCell"]}>
          <strong>{entry.poolName}</strong>
          <span className={styles["subMeta"]}>
            {profileLabel(ev.assetProfile)}
            {entry.dex ? ` · ${entry.dex}` : ""}
          </span>
        </div>
      </td>
      <td className={styles["num"]}>
        <div className={styles["scoreCell"]}>
          <strong>{ev.score}/100</strong>
          <span className={styles["subMeta"]}>
            L:{bd.liquidity} A:{bd.activity} F:{bd.flow} M:{bd.maturity}
          </span>
        </div>
      </td>
      <td>
        <div className={styles["signalsCell"]}>
          {ev.firedRules.map((rule) => (
            <span
              key={rule}
              className={cx(
                styles["sigPill"],
                rule.includes("FAIL") ? styles["sigNegative"] : styles["sigNeutral"],
              )}
            >
              {rule}
            </span>
          ))}
        </div>
      </td>
      <td className={styles["reasonCell"]}>{ev.summary}</td>
      <td className={styles["num"]}>
        <div className={styles["actionsCell"]}>
          {entry.baseTokenMint !== null ? (
            <>
              <button
                type="button"
                className={cx(styles["inspectBtn"], saved && styles["inspectBtnActive"])}
                aria-pressed={saved}
                onClick={() => onToggleBookmark(entry.baseTokenMint as string)}
              >
                {saved ? "Saved ★" : "Bookmark"}
              </button>
              <button
                type="button"
                className={cx(styles["inspectBtn"], hasAlert && styles["inspectBtnActive"])}
                onClick={() => onOpenAlert(entry)}
              >
                {hasAlert ? "Alert ✓" : "Set alert"}
              </button>
            </>
          ) : null}
          {tradeHref !== null ? (
            <Link href={tradeHref} className={styles["tradeLink"]}>
              Trade →
            </Link>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
