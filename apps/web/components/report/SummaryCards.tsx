import { groupThousands } from "@upb/core/format";
import type { ReportSummary, Total } from "@upb/core/model/report";
import { Bps } from "../ui/Bps";
import { Card } from "../ui/Card";
import { Usd } from "../ui/Usd";
import styles from "./SummaryCards.module.css";

const swaps = (n: number) => (n === 1 ? "1 swap" : `${groupThousands(String(n))} swaps`);

function TotalCard({
  title,
  total,
  why,
  abs = false,
  band = false,
  note,
}: {
  title: string;
  total: Total | null;
  why: string;
  abs?: boolean;
  band?: boolean;
  note: string | null;
}) {
  return (
    <Card title={title} className={styles["card"]}>
      <div className={styles["value"]}>
        {band && total !== null ? "± " : null}
        <Usd value={total?.value ?? null} why={why} abs={abs} />
      </div>
      <div className={styles["note"]}>{note ?? (total === null ? null : swaps(total.rows))}</div>
    </Card>
  );
}

/** Rows in the report: priced plus every unpriced reason. Swaps over the plan's limit are not rows. */
export function reportedRows(summary: ReportSummary): number {
  let rows = summary.priced;
  for (const n of Object.values(summary.unpriced)) rows += n ?? 0;
  return rows;
}

/**
 * The report's totals in US dollars. Each is the sum of its rows and null (shown "—" with the
 * reason) when no row contributes, never $0.00. Improvement is negative on the wire; its card
 * shows the magnitude because the label gives the direction.
 */
export function SummaryCards({ summary }: { summary: ReportSummary }) {
  const rows = reportedRows(summary);
  return (
    <div className={styles["grid"]}>
      <TotalCard
        title="Execution cost"
        total={summary.cost}
        why="No swap cost more than its band"
        note={null}
      />
      <TotalCard
        title="Improvement"
        total={summary.improvement}
        why="No swap beat the market by more than its band"
        abs
        note={null}
      />
      <Card title="Net cost" className={styles["card"]}>
        <div className={styles["value"]}>
          <Usd value={summary.net?.value ?? null} why="No priced swaps" />
        </div>
        <div className={styles["note"]}>
          Median <Bps value={summary.medianCentiBps} why="No priced swaps" />
        </div>
      </Card>
      <TotalCard
        title="Within noise"
        total={summary.noise}
        why="No swap within its band"
        note={null}
      />
      <TotalCard
        title="Fees"
        total={summary.fees}
        why="No fee could be valued"
        note={summary.fees === null ? null : `for ${summary.fees.rows} of ${rows}`}
      />
      <TotalCard
        title="Band"
        total={summary.bandWorstCase}
        why="No priced swaps"
        band
        note={summary.bandWorstCase === null ? null : "worst case"}
      />
    </div>
  );
}
