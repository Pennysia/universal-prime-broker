"use client";

import type { ReportView } from "@upb/core/model/report";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import errorStyles from "../../app/error.module.css";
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

interface ReportScreenBodyProps {
  reportId: string;
  attempt: number;
  fallbackView: ReportView | null;
  onView: (view: ReportView) => void;
  onRetry: () => void;
}

function ReportScreenBody({
  reportId,
  attempt,
  fallbackView,
  onView,
  onRetry,
}: ReportScreenBodyProps) {
  const state = useReport(reportId);
  const meta = useResource(attempt === 0 ? "meta" : `meta:${attempt}`, (api, signal) =>
    api.meta({ signal }),
  );
  const [open, setOpen] = useState<string | null>(null);
  const view = state.view ?? fallbackView;
  const waiting = view !== null && view.progress.nextPriceAt !== null && state.phase === "polling";
  const now = useNow(waiting);

  useEffect(() => {
    if (state.view !== null) onView(state.view);
  }, [state.view, onView]);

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
      <main id="main" tabIndex={-1}>
        <header className={styles["pageHeader"]}>
          <nav className={styles["crumbs"]} aria-label="Breadcrumb">
            <Link href="/">Store</Link>
            <span aria-hidden="true">/</span>
            <Link href="/report">Fill Report</Link>
          </nav>
          <h1>Fill-quality report</h1>
        </header>
        {pollError === null ? null : (
          <div className={errorStyles["retryRow"]} role="alert">
            <p className={styles["error"]}>{pollError}</p>
            <div className={errorStyles["actions"]}>
              <button type="button" className={errorStyles["secondary"]} onClick={onRetry}>
                Retry
              </button>
              {state.error === "not_found" ? (
                <Link href="/report" className={errorStyles["primary"]}>
                  New report
                </Link>
              ) : null}
            </div>
          </div>
        )}
      </main>
    );
  }

  const links = reportAttribution(meta.data?.attribution ?? null, view.rows);
  const row = open === null ? null : (view.rows.find((r) => r.signature === open) ?? null);
  return (
    <main id="main" tabIndex={-1}>
      <div className={styles["pageHeader"]}>
        <nav className={styles["crumbs"]} aria-label="Breadcrumb">
          <Link href="/">Store</Link>
          <span aria-hidden="true">/</span>
          <Link href="/report">Fill Report</Link>
          <span aria-hidden="true">/</span>
          <span className={styles["crumbCurrent"]} aria-current="page">
            {shortAddress(view.wallet)}
          </span>
        </nav>
        <header className={styles["head"]}>
          <h1>Fill-quality report</h1>
          <PlanBadge plan={view.plan} precision={reportPrecision(view, meta.data?.plan ?? null)} />
          <span className={styles["wallet"]}>
            <ExternalLink href={accountUrl(view.wallet)} title={view.wallet}>
              {shortAddress(view.wallet)}
            </ExternalLink>
          </span>
        </header>
      </div>
      <ReportProgress view={view} now={now} />
      <ReportNotice view={view} />
      {pollError === null ? null : (
        <div className={errorStyles["retryRow"]} role="alert">
          <p className={styles["error"]}>{pollError}</p>
          <div className={errorStyles["actions"]}>
            <button type="button" className={errorStyles["secondary"]} onClick={onRetry}>
              Retry
            </button>
            {state.error === "not_found" ? (
              <Link href="/report" className={errorStyles["primary"]}>
                New report
              </Link>
            ) : null}
          </div>
        </div>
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

/** The report page: badge, progress, cards, fills, drawer, assumptions, attribution. */
export function ReportScreen({ reportId }: { reportId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<{ id: string; view: ReportView } | null>(null);
  const onView = useCallback((view: ReportView) => setLast({ id: reportId, view }), [reportId]);
  const fallbackView = last !== null && last.id === reportId ? last.view : null;
  return (
    <ReportScreenBody
      key={`${reportId}:${attempt}`}
      reportId={reportId}
      attempt={attempt}
      fallbackView={fallbackView}
      onView={onView}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}
