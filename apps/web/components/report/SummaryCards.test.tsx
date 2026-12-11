import { decode } from "@upb/core/contract/codec";
import { FILL_ROW_EXAMPLE, REPORT_SUMMARY_EXAMPLE } from "@upb/core/contract/examples/report";
import { ReportSummarySchema } from "@upb/core/contract/report";
import type { CentiBps, UsdE18 } from "@upb/core/model/amount";
import type { CostClass, FillRow, ReportSummary } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { decodeRow } from "../../lib/report/testing";
import { structure } from "../../lib/ui/testing";
import { reportedRows, SummaryCards } from "./SummaryCards";

function constructed(): ReportSummary {
  const decoded = decode(ReportSummarySchema, JSON.stringify(REPORT_SUMMARY_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

const usd = (dollars: bigint, cents = 0n) => (dollars * 10n ** 18n + cents * 10n ** 16n) as UsdE18;

const BASE = decodeRow(FILL_ROW_EXAMPLE);

/** A counted row of `cls` at `vs` (centi-bps), with a dollar cost or none. */
function row(sig: string, cls: CostClass, vs: bigint, costUsd: UsdE18 | null): FillRow {
  return {
    ...BASE,
    signature: sig,
    cost: { ...BASE.cost, class: cls, vsMarketCentiBps: vs as CentiBps, costUsd },
  };
}

function rows(n: number, cls: CostClass, vs: bigint, costUsd: UsdE18 | null): FillRow[] {
  return Array.from({ length: n }, (_, i) => row(`${cls}-${vs}-${i}`, cls, vs, costUsd));
}

/** The card whose title is `title`, as markup without classes. */
function card(html: string, title: string): string {
  const start = html.indexOf(`<h2>${title}</h2>`);
  if (start < 0) throw new Error(`no card ${title}`);
  return html.slice(start, html.indexOf("</section>", start));
}

describe("SummaryCards", () => {
  it("shows every null total as an em dash with its reason, never $0.00", () => {
    const html = structure(<SummaryCards summary={constructed()} rows={[]} />);
    expect(html).not.toContain("$0.00");
    expect(card(html, "Execution cost")).toContain(
      '<span title="No swap cost more than its band">—</span>',
    );
    expect(card(html, "Improvement")).toContain("—");
    expect(card(html, "Net cost")).toContain('<span title="No priced swaps">—</span>');
    expect(card(html, "Within noise")).toContain("—");
    expect(card(html, "Fees")).toContain('<span title="No fee could be valued">—</span>');
    expect(card(html, "Band")).toContain("—");
    expect(card(html, "Band")).not.toContain("±");
    expect(card(html, "Net cost")).toContain('Median <data value="867">8.7 bps</data>');
  });

  it("shows known totals, improvement as a magnitude, fees as N of M and the band as ±", () => {
    const summary: ReportSummary = {
      ...constructed(),
      scanned: { signatures: 60, swaps: 41, skipped: {} },
      priced: 36,
      unpriced: { no_candle: 2, pending: 2 },
      cost: { value: usd(12n, 34n), rows: 20 },
      improvement: { value: usd(-3n, -10n), rows: 5 },
      net: { value: usd(9n, 24n), rows: 38 },
      noise: { value: usd(0n, 0n), rows: 13 },
      fees: { value: usd(1n, 2n), rows: 38 },
      bandWorstCase: { value: usd(4n, 50n), rows: 38 },
    };
    const all = [
      ...rows(20, "cost", 9_000n, usd(0n, 61n)),
      ...rows(5, "improvement", -4_000n, usd(0n, -62n)),
      ...rows(13, "noise", 100n, usd(0n, 0n)),
    ];
    const html = structure(<SummaryCards summary={summary} rows={all} />);
    expect(card(html, "Execution cost")).toContain(">$12.34</data></div><div>20 swaps</div>");
    expect(card(html, "Improvement")).toContain(">$3.10</data></div><div>5 swaps</div>");
    expect(card(html, "Net cost")).toContain(">$9.24</data></div><div>Median <data");
    expect(card(html, "Net cost")).not.toContain(" of ");
    expect(card(html, "Within noise")).toContain(">$0.00</data></div><div>13 swaps</div>");
    expect(card(html, "Fees")).toContain(">$1.02</data></div><div>for 38 of 40</div>");
    expect(card(html, "Band")).toContain("± <data");
    expect(card(html, "Band")).toContain(">$4.50</data></div><div>worst case</div>");
  });

  it("counts fees against the report's rows, not swaps over the plan's limit", () => {
    const summary: ReportSummary = {
      ...constructed(),
      scanned: { signatures: 40, swaps: 25, skipped: {} },
      priced: 10,
      unpriced: {},
      fees: { value: usd(1n, 2n), rows: 10 },
    };
    expect(reportedRows(summary)).toBe(10);
    const html = structure(<SummaryCards summary={summary} rows={[]} />);
    expect(card(html, "Fees")).toContain("<div>for 10 of 10</div>");
  });

  it("shows a net improvement with its sign", () => {
    const summary = {
      ...constructed(),
      improvement: { value: usd(-2n, 0n), rows: 1 },
      net: { value: usd(-2n, 0n), rows: 1 },
    };
    const html = structure(
      <SummaryCards summary={summary} rows={[row("i", "improvement", -2_000n, usd(-2n))]} />,
    );
    expect(card(html, "Net cost")).toContain(">−$2.00<");
  });

  it("says how many swaps a total covers when some have no dollar value", () => {
    const summary: ReportSummary = {
      ...constructed(),
      cost: { value: usd(4n, 80n), rows: 4 },
      noise: { value: usd(0n, 4n), rows: 2 },
      net: { value: usd(4n, 84n), rows: 6 },
      medianCentiBps: 11_900n as CentiBps,
      bandWorstCase: { value: usd(0n, 90n), rows: 6 },
    };
    const all = [
      ...rows(4, "cost", 11_900n, usd(1n, 20n)),
      ...rows(2, "cost", 13_000n, null),
      ...rows(2, "noise", 100n, usd(0n, 2n)),
    ];
    const html = structure(<SummaryCards summary={summary} rows={all} />);
    expect(card(html, "Execution cost")).toContain(">$4.80</data></div><div>4 of 6 swaps</div>");
    expect(card(html, "Within noise")).toContain(">$0.04</data></div><div>2 swaps</div>");
    // Two cost rows have no dollars, so a dollar net would leave them out: the median instead.
    expect(card(html, "Net cost")).toContain(
      '<data value="11900">1.19 %</data></div><div>median of 8 swaps</div>',
    );
    expect(card(html, "Net cost")).not.toContain("$");
    expect(card(html, "Band")).toContain("<div>worst case · 6 of 8 swaps</div>");
  });

  it("shows the median in Net cost when an improvement row lacks dollars", () => {
    const summary: ReportSummary = {
      ...constructed(),
      cost: { value: usd(2n, 40n), rows: 2 },
      improvement: { value: usd(-1n), rows: 1 },
      net: { value: usd(1n, 40n), rows: 3 },
      medianCentiBps: 5_000n as CentiBps,
    };
    const all = [
      ...rows(2, "cost", 11_900n, usd(1n, 20n)),
      row("i1", "improvement", -2_000n, usd(-1n)),
      row("i2", "improvement", -3_000n, null),
    ];
    const html = structure(<SummaryCards summary={summary} rows={all} />);
    // A dollar net would leave out the unvalued improvement: the median instead.
    expect(card(html, "Net cost")).toContain(
      '<data value="5000">50.0 bps</data></div><div>median of 4 swaps</div>',
    );
    expect(card(html, "Net cost")).not.toContain("$");
  });

  it("notes the share in Net cost when only noise rows lack dollars", () => {
    const summary: ReportSummary = {
      ...constructed(),
      cost: { value: usd(1n, 20n), rows: 1 },
      noise: { value: usd(0n, 2n), rows: 1 },
      net: { value: usd(1n, 22n), rows: 2 },
    };
    const all = [
      row("c", "cost", 11_900n, usd(1n, 20n)),
      row("n1", "noise", 100n, usd(0n, 2n)),
      row("n2", "noise", 200n, null),
    ];
    const html = structure(<SummaryCards summary={summary} rows={all} />);
    expect(card(html, "Net cost")).toContain(">$1.22</data>");
    expect(card(html, "Net cost")).toContain(" · 2 of 3 swaps</div>");
    expect(card(html, "Within noise")).toContain("<div>1 of 2 swaps</div>");
  });

  it("shows the count and median of a class with no dollar value, never a contradicting net", () => {
    // The demo report: six cost rows priced by prior trade with no USD price, one noise row with
    // one; the summary's dollar net is the noise row alone.
    const summary: ReportSummary = {
      ...constructed(),
      cost: null,
      noise: { value: -434_000_000_000_000n as UsdE18, rows: 1 },
      net: { value: -434_000_000_000_000n as UsdE18, rows: 1 },
      medianCentiBps: 11_900n as CentiBps,
    };
    const all = [
      ...rows(3, "cost", 11_000n, null),
      ...rows(3, "cost", 13_500n, null),
      row("n", "noise", -50n, -434_000_000_000_000n as UsdE18),
    ];
    const html = structure(<SummaryCards summary={summary} rows={all} />);
    expect(card(html, "Execution cost")).toContain(
      '<data value="12250">1.23 %</data></div><div>median of 6 swaps</div>',
    );
    expect(card(html, "Net cost")).toContain(
      '<data value="11900">1.19 %</data></div><div>median of 7 swaps</div>',
    );
    expect(card(html, "Net cost")).not.toContain("$");
    // Improvement has no rows: still the em dash with its reason.
    expect(card(html, "Improvement")).toContain(
      '<span title="No swap beat the market by more than its band">—</span>',
    );
  });

  it("shows an improvement median as a magnitude", () => {
    const summary: ReportSummary = { ...constructed(), improvement: null };
    const html = structure(
      <SummaryCards summary={summary} rows={rows(2, "improvement", -3_000n, null)} />,
    );
    expect(card(html, "Improvement")).toContain(
      '<data value="3000">30.0 bps</data></div><div>median of 2 swaps</div>',
    );
  });

  it("covers the example's noise row with no dollar value by its median", () => {
    const html = structure(<SummaryCards summary={constructed()} rows={[BASE]} />);
    expect(card(html, "Within noise")).toContain(
      '<data value="867">8.7 bps</data></div><div>median of 1 swap</div>',
    );
    expect(card(html, "Band")).toContain('<span title="No USD price for these swaps">—</span>');
  });
});
