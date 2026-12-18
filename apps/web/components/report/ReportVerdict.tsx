"use client";

import { formatBps, formatUsd } from "@upb/core/format";
import type { UsdE18 } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import Link from "next/link";
import { useMemo, useState } from "react";
import { tokenPath } from "../../lib/providers/catalog";
import { legLabel } from "../../lib/report/reasons";
import {
  computeExecutionVerdict,
  findBiggestLeaks,
  groupFillsByVenue,
} from "../../lib/report/report-analytics";
import { buildReportCsv, buildShareSummary } from "../../lib/report/report-export";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { buildAuditCardSpec, downloadShareCardPng } from "../../lib/ui/share-card";
import { Badge } from "../ui/Badge";
import styles from "./ReportAudit.module.css";

export interface ReportVerdictProps {
  readonly view: ReportView;
  readonly selectedVenue: string | null;
  readonly onSelectVenue: (venue: string | null) => void;
  readonly onInspectRow: (signature: string) => void;
}

function gradeClass(tone: "positive" | "neutral" | "warn" | "negative"): string | undefined {
  if (tone === "positive") return styles["gradePositive"];
  if (tone === "warn") return styles["gradeWarn"];
  if (tone === "negative") return styles["gradeNegative"];
  return undefined;
}

function formatNetCell(val: UsdE18 | null): { text: string; tone?: string | undefined } {
  if (val === null) return { text: "—" };
  if (val > 0n) return { text: `−${formatUsd(val)}`, tone: styles["neg"] };
  if (val < 0n) return { text: `+${formatUsd(-val as UsdE18)}`, tone: styles["pos"] };
  return { text: "$0.00" };
}

/** Execution Audit Verdict, Venue Leakage Scorecard, Biggest Leaks Spotlight, and CSV/Share export. */
export function ReportVerdict({
  view,
  selectedVenue,
  onSelectVenue,
  onInspectRow,
}: ReportVerdictProps) {
  const [copied, setCopied] = useState(false);
  const [sharedPng, setSharedPng] = useState(false);
  const verdict = useMemo(
    () => (view.summary !== null ? computeExecutionVerdict(view.summary, view.rows) : null),
    [view.summary, view.rows],
  );
  const venues = useMemo(() => groupFillsByVenue(view.rows), [view.rows]);
  const leaks = useMemo(() => findBiggestLeaks(view.rows, 3), [view.rows]);

  if (verdict === null) return null;

  const handleCopySummary = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(buildShareSummary(view)).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2_200);
      },
      () => undefined,
    );
  };

  const handleDownloadCsv = () => {
    if (typeof document === "undefined") return;
    const blob = new Blob([buildReportCsv(view)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pennysia-fill-audit-${shortAddress(view.wallet).replace(/[^a-zA-Z0-9]/g, "")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleShareCard = () => {
    const slug = shortAddress(view.wallet).replace(/[^a-zA-Z0-9]/g, "");
    void downloadShareCardPng(buildAuditCardSpec(view), `pennysia-audit-${slug}.png`).then((ok) => {
      if (!ok) return;
      setSharedPng(true);
      window.setTimeout(() => setSharedPng(false), 2_200);
    });
  };

  return (
    <section className={styles["stack"]} aria-label="Execution audit verdict">
      <div className={styles["verdictCard"]}>
        <div className={styles["verdictLeft"]}>
          <span
            className={cx(styles["gradeBox"], gradeClass(verdict.tone))}
            title={verdict.grade !== null ? `Execution grade ${verdict.grade}` : "Not enough data"}
          >
            {verdict.grade ?? "—"}
          </span>
          <div className={styles["verdictCopy"]}>
            <h2 className={styles["verdictTitle"]}>{verdict.headline}</h2>
            <p className={styles["verdictDetail"]}>{verdict.detail}</p>
            {verdict.upbMedianCentiBps !== null || verdict.externalMedianCentiBps !== null ? (
              <div className={styles["vsStrip"]}>
                {verdict.upbMedianCentiBps !== null ? (
                  <span className={styles["vsPill"]}>
                    Pennysia median <strong>{formatBps(verdict.upbMedianCentiBps)}</strong>
                  </span>
                ) : null}
                {verdict.externalMedianCentiBps !== null ? (
                  <span className={styles["vsPill"]}>
                    External median <strong>{formatBps(verdict.externalMedianCentiBps)}</strong>
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className={styles["verdictActions"]}>
          <button type="button" className={styles["actionBtn"]} onClick={handleCopySummary}>
            {copied ? "Copied summary" : "Copy summary"}
          </button>
          <button type="button" className={styles["actionBtn"]} onClick={handleShareCard}>
            {sharedPng ? "Card saved ✓" : "Share Card (PNG)"}
          </button>
          {view.rows.length > 0 ? (
            <button type="button" className={styles["actionBtn"]} onClick={handleDownloadCsv}>
              Export CSV ({view.rows.length})
            </button>
          ) : null}
          <Link href="/t/SOL" className={styles["actionBtn"]}>
            Compare live routes →
          </Link>
        </div>
      </div>

      {venues.length > 0 || leaks.length > 0 ? (
        <div className={styles["twoCol"]}>
          {venues.length > 0 ? (
            <section className={styles["panel"]} aria-label="Venue leakage scorecard">
              <div className={styles["panelHead"]}>
                <h2 className={styles["panelTitle"]}>Venue leakage scorecard</h2>
                <span className={styles["panelHint"]}>Click a venue to filter fills</span>
              </div>
              <div className={styles["tableWrap"]}>
                <table className={styles["venueTable"]}>
                  <thead>
                    <tr>
                      <th scope="col">Venue</th>
                      <th scope="col" className={styles["num"]}>
                        Swaps
                      </th>
                      <th scope="col" className={styles["num"]}>
                        Leaks
                      </th>
                      <th scope="col" className={styles["num"]}>
                        Median
                      </th>
                      <th scope="col" className={styles["num"]}>
                        Net vs mid
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {venues.map((v) => {
                      const net = formatNetCell(v.netUsdE18);
                      const isActive = selectedVenue === v.venue;
                      return (
                        <tr
                          key={v.venue}
                          className={isActive ? styles["venueRowActive"] : undefined}
                        >
                          <td>
                            <button
                              type="button"
                              className={styles["venueBtn"]}
                              aria-pressed={isActive}
                              onClick={() => onSelectVenue(isActive ? null : v.venue)}
                            >
                              {v.venue}
                            </button>
                          </td>
                          <td className={styles["num"]}>{v.swaps}</td>
                          <td className={cx(styles["num"], v.leaks > 0 && styles["neg"])}>
                            {v.leaks}
                          </td>
                          <td className={styles["num"]}>
                            {v.medianCentiBps !== null ? formatBps(v.medianCentiBps) : "—"}
                          </td>
                          <td className={cx(styles["num"], net.tone)}>{net.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className={styles["panel"]} aria-label="Biggest execution leaks">
            <div className={styles["panelHead"]}>
              <h2 className={styles["panelTitle"]}>Biggest leaks to fix</h2>
              <span className={styles["panelHint"]}>
                {leaks.length > 0 ? "Ranked by dollar & bps slip" : "Clean execution"}
              </span>
            </div>
            {leaks.length === 0 ? (
              <p className={styles["verdictDetail"]}>
                No swaps in this window leaked past their reference uncertainty band.
              </p>
            ) : (
              <ul className={styles["leakList"]}>
                {leaks.map(({ row, tradeSymbol }) => (
                  <li key={row.signature} className={styles["leakItem"]}>
                    <div className={styles["leakTop"]}>
                      <div>
                        <span className={styles["leakPair"]}>
                          {legLabel(row.sell)} → {legLabel(row.buy)}
                        </span>{" "}
                        <span className={styles["leakVenue"]}>via {row.venue.label}</span>
                      </div>
                      <span className={styles["leakNums"]}>
                        {row.cost.costUsd !== null ? `−${formatUsd(row.cost.costUsd)}` : null}
                        {row.cost.vsMarketCentiBps !== null ? (
                          <span>{formatBps(row.cost.vsMarketCentiBps)}</span>
                        ) : null}
                        {row.flags.includes("anomalous") ? (
                          <Badge tone="warn">Anomalous</Badge>
                        ) : null}
                      </span>
                    </div>
                    <div className={styles["leakActions"]}>
                      <button
                        type="button"
                        className={styles["inlineLink"]}
                        onClick={() => onInspectRow(row.signature)}
                      >
                        Inspect evidence
                      </button>
                      {tradeSymbol !== null ? (
                        <Link href={tokenPath(tradeSymbol)} className={styles["inlineLink"]}>
                          Re-quote {tradeSymbol} live →
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </section>
  );
}
