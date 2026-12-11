"use client";

import { useEffect, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { reportAttribution } from "../../lib/report/attribution";
import { reportPrecision } from "../../lib/report/plan";
import { useNow } from "../../lib/report/useNow";
import { useReport } from "../../lib/report/useReport";
import { errorCopy } from "../../lib/ui/errors";
import { accountUrl, shortAddress } from "../../lib/ui/links";
import { ExternalLink } from "../ui/ExternalLink";
import { AssumptionsTable } from "./AssumptionsTable";
import { FillDrawer } from "./FillDrawer";
import { FillTable } from "./FillTable";
import { PlanBadge } from "./PlanBadge";
import { ReportAttribution } from "./ReportAttribution";
import { ReportNotice } from "./ReportNotice";
import { ReportProgress } from "./ReportProgress";
import styles from "./ReportScreen.module.css";
import { SummaryCards } from "./SummaryCards";

/** The report page: badge, progress, cards, fills, drawer, assumptions, attribution. */
export function ReportScreen({ reportId }: { reportId: string }) {
  const state = useReport(reportId);
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const [open, setOpen] = useState<string | null>(null);
  const view = state.view;
  const waiting = view !== null && view.progress.nextPriceAt !== null && state.phase === "polling";
  const now = useNow(waiting);

  useEffect(() => {
    if (open === null) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const pollError = state.error === null ? null : errorCopy(state.error, "read").line;
  if (view === null) {
    return (
      <main>
        <h1>Report</h1>
        {pollError === null ? null : (
          <p className={styles["error"]} role="alert">
            {pollError}
          </p>
        )}
      </main>
    );
  }

  const links = reportAttribution(meta.data?.attribution ?? null, view.rows);
  const row = open === null ? null : (view.rows.find((r) => r.signature === open) ?? null);
  return (
    <main>
      <header className={styles["head"]}>
        <h1>Report</h1>
        <PlanBadge plan={view.plan} precision={reportPrecision(view, meta.data?.plan ?? null)} />
        <span className={styles["wallet"]}>
          <ExternalLink href={accountUrl(view.wallet)} title={view.wallet}>
            {shortAddress(view.wallet)}
          </ExternalLink>
        </span>
      </header>
      <ReportProgress view={view} now={now} />
      <ReportNotice view={view} />
      {pollError === null ? null : (
        <p className={styles["error"]} role="alert">
          {pollError}
        </p>
      )}
      {view.summary === null ? null : (
        <>
          <SummaryCards summary={view.summary} rows={view.rows} />
          <ReportAttribution links={links} />
        </>
      )}
      {view.rows.length === 0 ? null : (
        <>
          <FillTable rows={view.rows} selected={open} onOpen={setOpen} />
          <ReportAttribution links={links} />
        </>
      )}
      <section className={styles["section"]}>
        <h2>Assumptions</h2>
        <AssumptionsTable assumptions={meta.data?.assumptions ?? null} />
      </section>
      {row === null ? null : <FillDrawer row={row} onClose={() => setOpen(null)} />}
    </main>
  );
}
