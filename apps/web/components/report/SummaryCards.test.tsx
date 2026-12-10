import { decode } from "@upb/core/contract/codec";
import { REPORT_SUMMARY_EXAMPLE } from "@upb/core/contract/examples/report";
import { ReportSummarySchema } from "@upb/core/contract/report";
import type { UsdE18 } from "@upb/core/model/amount";
import type { ReportSummary } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { structure } from "../../lib/ui/testing";
import { reportedRows, SummaryCards } from "./SummaryCards";

function constructed(): ReportSummary {
  const decoded = decode(ReportSummarySchema, JSON.stringify(REPORT_SUMMARY_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

const usd = (dollars: bigint, cents = 0n) => (dollars * 10n ** 18n + cents * 10n ** 16n) as UsdE18;

/** The card whose title is `title`, as markup without classes. */
function card(html: string, title: string): string {
  const start = html.indexOf(`<h2>${title}</h2>`);
  if (start < 0) throw new Error(`no card ${title}`);
  return html.slice(start, html.indexOf("</section>", start));
}

describe("SummaryCards", () => {
  it("shows every null total as an em dash with its reason, never $0.00", () => {
    const html = structure(<SummaryCards summary={constructed()} />);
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
    const html = structure(<SummaryCards summary={summary} />);
    expect(card(html, "Execution cost")).toContain(">$12.34</data></div><div>20 swaps</div>");
    expect(card(html, "Improvement")).toContain(">$3.10</data></div><div>5 swaps</div>");
    expect(card(html, "Net cost")).toContain(">$9.24</data>");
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
    const html = structure(<SummaryCards summary={summary} />);
    expect(card(html, "Fees")).toContain("<div>for 10 of 10</div>");
  });

  it("shows a net improvement with its sign", () => {
    const summary = { ...constructed(), net: { value: usd(-2n, 0n), rows: 3 } };
    expect(card(structure(<SummaryCards summary={summary} />), "Net cost")).toContain(">−$2.00<");
  });
});
