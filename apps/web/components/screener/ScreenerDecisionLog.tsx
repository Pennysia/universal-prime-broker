"use client";

import { useMemo, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { formatDefaultAlertTarget, useScreenerAlerts } from "../../lib/market/screener-alerts";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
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
import { type AlertDraft, ScreenerAlertsPanel } from "./ScreenerAlertsPanel";
import { ScreenerDecisionLogRow } from "./ScreenerDecisionLogRow";

export interface ScreenerDecisionLogProps {
  readonly entries: readonly DecisionLogEntry[];
  readonly observedByMint?: ReadonlyMap<
    string,
    { readonly priceUsd: number | null; readonly change24hPct: number | null }
  >;
  readonly onClear?: () => void;
}

/** Interactive Stage 4 Decision Log & Stage 5 Alert/Bookmark/Trade panel for `/screener`. */
export function ScreenerDecisionLog({
  entries,
  observedByMint,
  onClear,
}: ScreenerDecisionLogProps) {
  const [filter, setFilter] = useState<VerdictFilter>("all");
  const [draft, setDraft] = useState<AlertDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const bookmarks = useBookmarks();
  const alerts = useScreenerAlerts();

  const counts = useMemo(() => countDecisionVerdicts(entries), [entries]);
  const visible = useMemo(() => filterDecisionLog(entries, filter), [entries, filter]);

  const filterButtons = [
    ["all", "All", counts.all],
    ["actionable", "Actionable", counts.actionable],
    ["watch", "Watch", counts.watch],
    ["avoid", "Avoid", counts.avoid],
  ] as const satisfies readonly (readonly [VerdictFilter, string, number])[];

  const openAlertComposer = (entry: DecisionLogEntry) => {
    const mint = entry.baseTokenMint;
    if (mint === null) return;
    const sym = entry.reviewedSymbol ?? entry.poolName.split("/")[0]?.trim() ?? shortAddress(mint);
    const defaultPrice = formatDefaultAlertTarget(entry.priceUsd);
    setDraft({
      mint,
      symbol: sym,
      condition: defaultPrice !== null ? "price_above" : "change_24h_abs",
      targetStr: defaultPrice ?? "10",
    });
    setDraftError(null);
  };

  const submitAlert = () => {
    if (draft === null) return;
    if (!alerts.add(draft)) {
      setDraftError("Enter a positive decimal target (e.g. 190 or 10).");
      return;
    }
    setDraft(null);
    setDraftError(null);
  };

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
          <span className={styles["proPill"]}>Pennysia Model · Session Audit Trail</span>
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

      <ScreenerAlertsPanel
        rules={alerts.rules}
        draft={draft}
        draftError={draftError}
        observedByMint={observedByMint}
        onChangeDraft={(next) => {
          setDraft(next);
          setDraftError(null);
        }}
        onSubmitDraft={submitAlert}
        onCancelDraft={() => setDraft(null)}
        onRemoveRule={alerts.remove}
      />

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
                    Stage 5 Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((entry) => (
                  <ScreenerDecisionLogRow
                    key={entry.id}
                    entry={entry}
                    saved={entry.baseTokenMint !== null && bookmarks.has(entry.baseTokenMint)}
                    hasAlert={
                      entry.baseTokenMint !== null && alerts.hasForMint(entry.baseTokenMint)
                    }
                    onToggleBookmark={bookmarks.toggle}
                    onOpenAlert={openAlertComposer}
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
