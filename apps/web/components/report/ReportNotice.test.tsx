import { REPORT_VIEW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { ReportView } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { reportNotice } from "../../lib/report/states";
import { decodeView, unpricedRow } from "../../lib/report/testing";
import { structure } from "../../lib/ui/testing";
import { ReportNotice } from "./ReportNotice";

const done = decodeView(REPORT_VIEW_EXAMPLE);
const summary = done.summary;
if (summary === null) throw new Error("the example has a summary");
const row = done.rows[0];
if (row === undefined) throw new Error("the example has a row");

const cases: [string, ReportView, string | null, string | null][] = [
  ["a priced report", done, null, null],
  ["still running", { ...done, state: "running", rows: [], summary: null }, null, null],
  ["no swaps found", { ...done, rows: [], summary: null }, "empty", "No swaps found."],
  [
    "no swaps in the window",
    {
      ...done,
      rows: [],
      summary: { ...summary, priced: 0, scanned: { ...summary.scanned, swaps: 0 } },
    },
    "empty",
    "No swaps in the last 2 days.",
  ],
  [
    "all unpriced",
    {
      ...done,
      rows: [unpricedRow(row, row.signature, "no_pool")],
      summary: { ...summary, priced: 0, unpriced: { no_pool: 1 } },
    },
    "all_unpriced",
    "No swap could be priced.",
  ],
  [
    "budget reached",
    { ...done, state: "running", summary: { ...summary, unpriced: { budget: 3 } } },
    "budget",
    "Budget reached: 3 swaps unpriced.",
  ],
  ["budget error", { ...done, error: "budget_exhausted" }, "budget", "Budget reached for now."],
  [
    "plan error",
    { ...done, state: "failed", error: "plan_error" },
    "plan_error",
    "CoinGecko plan error: no references.",
  ],
  [
    "failed",
    { ...done, state: "failed", error: "upstream_unavailable" },
    "failed",
    "An upstream service is unavailable.",
  ],
  ["failed, no code", { ...done, state: "failed", error: null }, "failed", "Report failed."],
];

describe("ReportNotice", () => {
  it.each(cases)("%s", (_name, view, kind, line) => {
    expect(reportNotice(view)?.kind ?? null).toBe(kind);
    const html = structure(<ReportNotice view={view} />);
    expect(html).toBe(line === null ? "" : `<p role="status">${line}</p>`);
  });
});
