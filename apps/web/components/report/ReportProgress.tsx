import { formatAge, groupThousands } from "@upb/core/format";
import type { UnixMs } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import type { ReactNode } from "react";
import { progressFigures, stateLabel } from "../../lib/report/progress";
import { Badge } from "../ui/Badge";
import { Unknown } from "../ui/Unknown";
import styles from "./ReportProgress.module.css";

const count = (n: number | null, why: string): ReactNode =>
  n === null ? <Unknown why={why} /> : <data value={n}>{groupThousands(String(n))}</data>;

/** One line: state, scanned, found, priced, the budget wait and the call estimate. */
export function ReportProgress({ view, now }: { view: ReportView; now: UnixMs }) {
  const f = progressFigures(view, now);
  const tone = f.state === "failed" ? "negative" : f.state === "done" ? "positive" : "neutral";
  return (
    <div className={styles["line"]}>
      <Badge tone={tone}>{stateLabel(f.state)}</Badge>
      <dl className={styles["figures"]}>
        <div>
          <dt>Scanned</dt>
          <dd>{count(f.scanned, "Not scanned yet")}</dd>
        </div>
        <div>
          <dt>Swaps</dt>
          <dd>{count(f.found, "Not scanned yet")}</dd>
        </div>
        <div>
          <dt>Priced</dt>
          <dd>{count(f.priced, "None priced yet")}</dd>
        </div>
        {f.budgetWaitMs === null ? null : (
          <div>
            <dt>Next price</dt>
            <dd>{formatAge(f.budgetWaitMs, "upper").replace("≤ ", "in ")}</dd>
          </div>
        )}
        <div>
          <dt>Estimate</dt>
          <dd>
            <data value={f.estimateCalls}>~{groupThousands(String(f.estimateCalls))}</data> calls
          </dd>
        </div>
      </dl>
    </div>
  );
}
