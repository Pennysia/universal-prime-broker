import { FILL_ROW_EXAMPLE, REPORT_VIEW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { CentiBps, UsdE18 } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import type { FillRow } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { ReportVerdict } from "../../components/report/ReportVerdict";
import { markup } from "../ui/testing";
import {
  computeExecutionVerdict,
  filterFillRows,
  findBiggestLeaks,
  groupFillsByVenue,
} from "./report-analytics";
import { buildReportCsv, buildShareSummary } from "./report-export";
import { decodeRow, decodeView, unpricedRow } from "./testing";

const baseRow = decodeRow(FILL_ROW_EXAMPLE);
const sig = (n: number) => base58Encode(new Uint8Array(64).fill(n));

const leakRow: FillRow = {
  ...baseRow,
  signature: sig(11),
  via: "external",
  venue: { programs: [], label: "Raydium" },
  cost: {
    ...baseRow.cost,
    vsMarketCentiBps: 18_500n as CentiBps,
    lowerBoundCentiBps: 17_000n as CentiBps,
    costUsd: 42_500_000_000_000_000_000n as UsdE18, // $42.50 leak
    class: "cost",
  },
  flags: ["anomalous"],
};

const improvedRow: FillRow = {
  ...baseRow,
  signature: sig(12),
  via: "upb",
  venue: { programs: [], label: "Jupiter" },
  cost: {
    ...baseRow.cost,
    vsMarketCentiBps: -2_000n as CentiBps,
    lowerBoundCentiBps: -3_500n as CentiBps,
    costUsd: -4_000_000_000_000_000_000n as UsdE18, // +$4.00 improved
    class: "improvement",
  },
  flags: [],
};

const unpriced = unpricedRow(baseRow, sig(13), "no_pool");

describe("Fill-Quality Audit analytics and verdict UI", () => {
  it("computes execution grade, venue leakage breakdown, leaks spotlight, and filters accurately", () => {
    const decoded = decodeView(REPORT_VIEW_EXAMPLE);
    const view = {
      ...decoded,
      rows: [leakRow, improvedRow, unpriced],
      summary: decoded.summary
        ? {
            ...decoded.summary,
            medianCentiBps: 8_250n as CentiBps,
            net: { value: 38_500_000_000_000_000_000n as UsdE18, rows: 2 },
          }
        : null,
    };

    if (view.summary === null) throw new Error("expected summary");
    const verdict = computeExecutionVerdict(view.summary, view.rows);
    expect(verdict.grade).toBe("C");
    expect(verdict.headline).toContain("$38.50");
    expect(verdict.leakCount).toBe(1);
    expect(verdict.improvedCount).toBe(1);
    expect(verdict.flaggedCount).toBe(1);
    expect(verdict.upbMedianCentiBps).toBe(-2_000n);
    expect(verdict.externalMedianCentiBps).toBe(18_500n);

    const venues = groupFillsByVenue(view.rows);
    expect(venues[0]?.venue).toBe("Raydium");
    expect(venues[0]?.leaks).toBe(1);
    expect(venues[0]?.netUsdE18).toBe(42_500_000_000_000_000_000n);

    const leaks = findBiggestLeaks(view.rows, 3);
    expect(leaks).toHaveLength(1);
    expect(leaks[0]?.row.signature).toBe(leakRow.signature);
    expect(leaks[0]?.tradeSymbol).toBe("SOL");

    expect(filterFillRows(view.rows, "leaks", null)).toHaveLength(1);
    expect(filterFillRows(view.rows, "improved", null)).toHaveLength(1);
    expect(filterFillRows(view.rows, "flagged", null)).toHaveLength(1);
    expect(filterFillRows(view.rows, "unscored", null)).toHaveLength(1);
    expect(filterFillRows(view.rows, "all", "Raydium")).toHaveLength(1);

    const csv = buildReportCsv(view);
    expect(csv.split("\n")).toHaveLength(4);
    expect(csv).toContain("Raydium");
    expect(csv).toContain("anomalous");

    const share = buildShareSummary(view);
    expect(share).toContain("Grade C");
    expect(share).toContain("Raydium");

    const html = markup(
      <ReportVerdict
        view={view}
        selectedVenue={null}
        onSelectVenue={() => {}}
        onInspectRow={() => {}}
      />,
    );
    expect(html).toContain("Venue leakage scorecard");
    expect(html).toContain("Biggest leaks to fix");
    expect(html).toContain("Export CSV (3)");
    expect(html).toContain("Re-quote SOL live →");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
