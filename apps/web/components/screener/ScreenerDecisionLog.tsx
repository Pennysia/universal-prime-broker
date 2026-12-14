"use client";

import { useMemo, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { cx } from "../../lib/ui/cx";
import {
  buildDecisionLogCsv,
  buildDecisionLogJson,
  countDecisionVerdicts,
  type DecisionLogEntry,
  downloadDecisionLogFile,
  filterDecisionLog,
  type VerdictFilter,
} from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerDecisionLogRow } from "./ScreenerDecisionLogRow";

export interface ScreenerDecisionLogProps {
  readonly entries: readonly DecisionLogEntry[];
  readonly onClear?: () => void;
}

/** Interactive Decision Log panel for `/screener` with CSV/JSON export & Watchlist bookmarking. */
export function ScreenerDecisionLog({ entries, onClear }: ScreenerDecisionLogProps) {
  const [filter, setFilter] = useState<VerdictFilter>("all");
  const bookmarks = useBookmarks();

  const counts = useMemo(() => countDecisionVerdicts(entries), [entries]);
  const visible = useMemo(() => filterDecisionLog(entries, filter), [entries, filter]);

  const filterButtons = [
    ["all", "All", counts.all],
    ["actionable", "Actionable", counts.actionable],
    ["watch", "Watch", counts.watch],
    ["avoid", "Avoid", counts.avoid],
  ] as const satisfies readonly (readonly [VerdictFilter, string, number])[];

  return (
    <section
      id="decision-log"
      className={styles["logSection"]}
      aria-labelledby="screener-decision-log-heading"
    >
      <div className={styles["logHeader"]}>
        <div className={styles["logTitleGroup"]}>
          <h2 id="screener-decision-log-heading" className={styles["logHeading"]}>
            Decision Log
          </h2>
        </div>
        <div className={styles["logControls"]}>
          <fieldset className={styles["verdictFilters"]} aria-label="Filter by verdict">
            {filterButtons.map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                className={cx(styles["filterPill"], filter === id && styles["filterPillActive"])}
                onClick={() => setFilter(id)}
              >
                {label} ({count})
              </button>
            ))}
          </fieldset>
          <div className={styles["exportRow"]}>
            <button
              type="button"
              className={styles["ghostBtn"]}
              disabled={visible.length === 0}
              onClick={() =>
                downloadDecisionLogFile(buildDecisionLogJson(visible), "application/json", "json")
              }
            >
              Export JSON
            </button>
            <button
              type="button"
              className={styles["ghostBtn"]}
              disabled={visible.length === 0}
              onClick={() =>
                downloadDecisionLogFile(
                  buildDecisionLogCsv(visible),
                  "text/csv;charset=utf-8",
                  "csv",
                )
              }
            >
              Export CSV
            </button>
            {onClear !== undefined && entries.length > 0 ? (
              <button type="button" className={styles["ghostBtn"]} onClick={onClear}>
                Clear log
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className={styles["tableCard"]}>
        {visible.length === 0 ? (
          <p className={styles["emptyBox"]}>
            {entries.length === 0
              ? "Run a screen or inspect a pool's Risk drawer to populate the Decision Log."
              : `No ${filter} entries in the current Decision Log.`}
          </p>
        ) : (
          <div className={styles["tableScroll"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">Verdict</th>
                  <th scope="col">Time / Stage</th>
                  <th scope="col">Pool / Profile</th>
                  <th scope="col" className={styles["num"]}>
                    Pennysia Score
                  </th>
                  <th scope="col">Fired Rules</th>
                  <th scope="col">Reasons</th>
                  <th scope="col" className={styles["num"]}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((entry) => (
                  <ScreenerDecisionLogRow
                    key={entry.id}
                    entry={entry}
                    saved={entry.baseTokenMint !== null && bookmarks.has(entry.baseTokenMint)}
                    onToggleBookmark={bookmarks.toggle}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
