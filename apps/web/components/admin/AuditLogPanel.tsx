"use client";

import type { AdminAuditEntry } from "@upb/core/contract/admin";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";

export interface AuditLogPanelProps {
  readonly audit: readonly AdminAuditEntry[];
}

function formatTimestamp(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  return date
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, " UTC");
}

function formatVal(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "unset";
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${value.join(", ")}]`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function actionTone(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes("pause") || lower.includes("reset")) return styles["pillWarn"] ?? "";
  if (lower.includes("toggle") || lower.includes("patch") || lower.includes("config")) {
    return styles["pillSafe"] ?? "";
  }
  return styles["pillNeutral"] ?? "";
}

/**
 * Chronological operator audit trail showing every runtime policy mutation, kill-switch toggle,
 * source pause/resume, and reset with field-by-field before -> after diffs.
 */
export function AuditLogPanel({ audit }: AuditLogPanelProps) {
  return (
    <section className={styles["panel"]} aria-label="Operator audit log">
      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Timestamp</th>
              <th scope="col">Action</th>
              <th scope="col">Actor</th>
              <th scope="col">Changes (Before &rarr; After)</th>
            </tr>
          </thead>
          <tbody>
            {audit.length === 0 ? (
              <tr>
                <td colSpan={4} className={styles["emptyState"]}>
                  No operator changes recorded yet in this server process.
                </td>
              </tr>
            ) : (
              audit.map((entry) => (
                <tr key={entry.id}>
                  <td className={styles["metricCell"]}>
                    <time dateTime={new Date(entry.at).toISOString()}>
                      {formatTimestamp(entry.at)}
                    </time>
                  </td>
                  <td>
                    <span className={cx(styles["pill"], actionTone(entry.action))}>
                      {entry.action}
                    </span>
                  </td>
                  <td className={styles["metricCell"]}>{entry.actor}</td>
                  <td>
                    {entry.changes.length === 0 ? (
                      <span className={styles["itemId"]}>No field deltas</span>
                    ) : (
                      <div className={styles["diffList"]}>
                        {entry.changes.map((change) => (
                          <div
                            key={`${entry.id}:${change.field}:${formatVal(change.after)}`}
                            className={styles["diffLine"]}
                          >
                            <span className={styles["diffField"]}>{change.field}:</span>
                            <span className={styles["diffBefore"]}>{formatVal(change.before)}</span>
                            <span aria-hidden="true">&rarr;</span>
                            <span className={styles["diffAfter"]}>{formatVal(change.after)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
