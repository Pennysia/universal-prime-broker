import { groupThousands } from "@upb/core/format";
import type { CentiBps } from "@upb/core/model/amount";
import type { FillRow, ReportSummary, Total } from "@upb/core/model/report";
import { type Coverage, coverage, type SummaryCoverage } from "@upb/core/summary";
import type { ReactNode } from "react";
import { Bps } from "../ui/Bps";
import { Card } from "../ui/Card";
import { Usd } from "../ui/Usd";
import styles from "./SummaryCards.module.css";

const count = (n: number) => groupThousands(String(n));
const swaps = (n: number) => (n === 1 ? "1 swap" : `${count(n)} swaps`);
/** "6 swaps", or "4 of 6 swaps" when only some have a dollar value. */
const share = (valued: number, rows: number) =>
  valued === rows ? swaps(rows) : `${count(valued)} of ${swaps(rows)}`;

const NO_USD = "No USD price for these swaps";

function Figure({ title, value, note }: { title: string; value: ReactNode; note: ReactNode }) {
  return (
    <Card title={title} className={styles["card"]}>
      <div className={styles["value"]}>{value}</div>
      <div className={styles["note"]}>{note}</div>
    </Card>
  );
}

/** The median of rows with no dollar value, as a magnitude when the label gives the direction. */
function MedianOf({ cover, abs }: { cover: Coverage; abs: boolean }) {
  const m = cover.medianCentiBps;
  const shown = abs && m !== null && m < 0n ? (-m as CentiBps) : m;
  return <Bps value={shown} why={NO_USD} />;
}

/**
 * One class's dollar total. It sums only the rows with a dollar value, so the note says how many
 * of the class that is; when none has one, the card shows the class's median instead of an
 * empty figure, so it never contradicts the rows.
 */
function ClassCard({
  title,
  total,
  cover,
  why,
  abs = false,
}: {
  title: string;
  total: Total | null;
  cover: Coverage;
  why: string;
  abs?: boolean;
}) {
  if (cover.rows === 0)
    return <Figure title={title} value={<Usd value={null} why={why} />} note={null} />;
  if (total === null || cover.valued === 0) {
    return (
      <Figure
        title={title}
        value={<MedianOf cover={cover} abs={abs} />}
        note={`median of ${swaps(cover.rows)}`}
      />
    );
  }
  return (
    <Figure
      title={title}
      value={<Usd value={total.value} why={why} abs={abs} />}
      note={share(cover.valued, cover.rows)}
    />
  );
}

/**
 * Net cost in dollars only when every cost and improvement row has a dollar value: otherwise the
 * sum would rest on the rows that happen to have one (e.g. noise alone), so the card shows the
 * median of every counted row instead.
 */
function NetCard({ summary, cover }: { summary: ReportSummary; cover: SummaryCoverage }) {
  const all = cover.all;
  const median = <Bps value={summary.medianCentiBps} why="No priced swaps" />;
  if (all.rows === 0) {
    return (
      <Figure
        title="Net cost"
        value={<Usd value={null} why="No priced swaps" />}
        note={<>Median {median}</>}
      />
    );
  }
  const whole = [cover.cost, cover.improvement].every((c) => c.valued === c.rows);
  if (summary.net === null || !whole) {
    return <Figure title="Net cost" value={median} note={`median of ${swaps(all.rows)}`} />;
  }
  const partial = all.valued < all.rows ? ` · ${share(all.valued, all.rows)}` : "";
  return (
    <Figure
      title="Net cost"
      value={<Usd value={summary.net.value} why="No priced swaps" />}
      note={
        <>
          Median {median}
          {partial}
        </>
      }
    />
  );
}

/** Rows in the report: priced plus every unpriced reason. Swaps over the plan's limit are not rows. */
export function reportedRows(summary: ReportSummary): number {
  let rows = summary.priced;
  for (const n of Object.values(summary.unpriced)) rows += n ?? 0;
  return rows;
}

/**
 * The report's totals in US dollars. Each is the sum of its rows with a dollar value; a card
 * whose rows lack one says how many it covers, or shows the class's median when it covers none.
 * Null (shown "—" with the reason) only when no row is in the class, never $0.00. Improvement
 * is negative on the wire; its card shows the magnitude because the label gives the direction.
 */
export function SummaryCards({
  summary,
  rows,
}: {
  summary: ReportSummary;
  rows: readonly FillRow[];
}) {
  const reported = reportedRows(summary);
  const cover = coverage(rows);
  const band = summary.bandWorstCase;
  return (
    <div className={styles["grid"]}>
      <ClassCard
        title="Execution cost"
        total={summary.cost}
        cover={cover.cost}
        why="No swap cost more than its band"
      />
      <ClassCard
        title="Improvement"
        total={summary.improvement}
        cover={cover.improvement}
        why="No swap beat the market by more than its band"
        abs
      />
      <NetCard summary={summary} cover={cover} />
      <ClassCard
        title="Within noise"
        total={summary.noise}
        cover={cover.noise}
        why="No swap within its band"
      />
      <Figure
        title="Fees"
        value={<Usd value={summary.fees?.value ?? null} why="No fee could be valued" />}
        note={summary.fees === null ? null : `for ${summary.fees.rows} of ${reported}`}
      />
      <Figure
        title="Band"
        value={
          band === null ? (
            <Usd value={null} why={cover.all.rows === 0 ? "No priced swaps" : NO_USD} />
          ) : (
            <>
              {"± "}
              <Usd value={band.value} why="No priced swaps" />
            </>
          )
        }
        note={
          band === null
            ? null
            : band.rows < cover.all.rows
              ? `worst case · ${share(band.rows, cover.all.rows)}`
              : "worst case"
        }
      />
    </div>
  );
}
