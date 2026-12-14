"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { reportPath } from "../../lib/report/ids";
import { loadRecentReports, type RecentReportEntry } from "../../lib/report/report-export";
import { shortAddress } from "../../lib/ui/links";
import styles from "./ReportAudit.module.css";

const VALUE_PILLARS = [
  {
    title: "Catch hidden slippage & MEV",
    body: "Every on-chain swap is benchmarked against 1-second and 1-minute historical pool candles, automatically flagging sandwich and anomalous price outliers.",
  },
  {
    title: "Venue leakage scorecard",
    body: "Groups your history by DEX and router (Jupiter, Raydium, Orca, Meteora, PumpSwap, Pennysia) to expose which apps and pools cost you the most bps.",
  },
  {
    title: "Verifiable evidence & CSV export",
    body: "Inspect exact candle windows, uncertainty bands, and itemized Solana fees per fill, then export the full audit to CSV or copy a shareable summary.",
  },
] as const;

/** Value-proposition pillars and local recent-audits strip for `/report`. */
export function ReportLandingExtras() {
  const [recent, setRecent] = useState<readonly RecentReportEntry[]>([]);

  useEffect(() => {
    setRecent(loadRecentReports());
  }, []);

  return (
    <div className={styles["landingStack"]}>
      {recent.length > 0 ? (
        <section className={styles["recentWrap"]} aria-label="Recent wallet audits">
          <span className={styles["recentHead"]}>Recent audits on this browser</span>
          <ul className={styles["recentList"]}>
            {recent.map((item) => (
              <li key={item.reportId}>
                <Link href={reportPath(item.reportId)} className={styles["recentLink"]}>
                  {shortAddress(item.wallet)} ↗
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={styles["valueGrid"]} aria-label="What Fill-Quality Audit reveals">
        {VALUE_PILLARS.map((item) => (
          <article key={item.title} className={styles["valueCard"]}>
            <h2 className={styles["valueTitle"]}>{item.title}</h2>
            <p className={styles["valueBody"]}>{item.body}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
