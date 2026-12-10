import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { REPORT_VIEW_EXAMPLE } from "@upb/core/contract/examples/report";
import { MetaViewSchema } from "@upb/core/contract/meta";
import { ReportViewSchema } from "@upb/core/contract/report";
import type { UnixMs } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { planBadgeText, reportPrecision } from "../../lib/report/plan";
import { structure } from "../../lib/ui/testing";
import { PlanBadge } from "./PlanBadge";
import { ReportProgress } from "./ReportProgress";

function constructed(): ReportView {
  const decoded = decode(ReportViewSchema, JSON.stringify(REPORT_VIEW_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

function meta() {
  const decoded = decode(MetaViewSchema, JSON.stringify(META_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

const NOW = 1_765_400_400_000 as UnixMs;

describe("PlanBadge", () => {
  it.each([
    ["keyless", "minute", "Keyless · minute candles", false],
    ["demo", "minute", "Demo · minute candles", false],
    ["analyst", "second", "Analyst · 1-second candles", false],
    ["analyst", "minute", "Analyst · minute candles", true],
    ["keyless", null, "Keyless", false],
  ] as const)("%s at %s: %s", (plan, precision, label, downgraded) => {
    expect(planBadgeText(plan, precision)).toMatchObject({ label, downgraded });
    expect(structure(<PlanBadge plan={plan} precision={precision} />)).toContain(
      `>${label}</span>`,
    );
  });

  it("reads the precision from the priced rows' methods, then from meta", () => {
    const view = constructed();
    expect(reportPrecision(view, null)).toBe("minute");
    const summary = view.summary;
    if (summary === null) throw new Error("the example has a summary");
    expect(
      reportPrecision({ ...view, summary: { ...summary, methods: { usd_1s: 2 } } }, null),
    ).toBe("second");
    const none = { ...view, summary: null };
    expect(reportPrecision(none, meta().plan)).toBe("minute");
    expect(reportPrecision({ ...none, plan: "analyst" }, meta().plan)).toBeNull();
  });

  it("does not call prior_trade rows minute candles on an Analyst report", () => {
    const view = constructed();
    const summary = view.summary;
    if (summary === null) throw new Error("the example has a summary");
    const priorOnly: ReportView = {
      ...view,
      plan: "analyst",
      summary: { ...summary, methods: { prior_trade: 4 } },
    };
    expect(reportPrecision(priorOnly, null)).toBeNull();
    const analystMeta = { ...meta().plan, plan: "analyst" as const, precision: "second" as const };
    expect(reportPrecision(priorOnly, analystMeta)).toBe("second");
    expect(planBadgeText("analyst", reportPrecision(priorOnly, null)).downgraded).toBe(false);
  });
});

describe("ReportProgress", () => {
  it("shows a finished report's figures", () => {
    const html = structure(<ReportProgress view={constructed()} now={NOW} />);
    expect(html).toContain("<span>Done</span>");
    expect(html).toContain('<dt>Scanned</dt><dd><data value="12">12</data></dd>');
    expect(html).toContain('<dt>Swaps</dt><dd><data value="1">1</data></dd>');
    expect(html).toContain('<dt>Priced</dt><dd><data value="1">1</data></dd>');
    expect(html).toContain('<dt>Estimate</dt><dd><data value="3">~3</data> calls</dd>');
    expect(html).not.toContain("Next price");
  });

  it("shows unknown counts with a reason while queued", () => {
    const view: ReportView = {
      ...constructed(),
      state: "queued",
      summary: null,
      progress: { done: 0, total: null, estimateCalls: 12, nextPriceAt: null },
    };
    const html = structure(<ReportProgress view={view} now={NOW} />);
    expect(html).toContain("<span>Queued</span>");
    expect(html).toContain('<dt>Scanned</dt><dd><span title="Not scanned yet">—</span></dd>');
    expect(html).toContain('<dt>Priced</dt><dd><span title="None priced yet">—</span></dd>');
  });

  it("shows the budget wait while running", () => {
    const view: ReportView = {
      ...constructed(),
      state: "running",
      progress: { done: 3, total: 12, estimateCalls: 12, nextPriceAt: (NOW + 13_200) as UnixMs },
    };
    const html = structure(<ReportProgress view={view} now={NOW} />);
    expect(html).toContain("<dt>Next price</dt><dd>in 14 s</dd>");
    expect(html).toContain('<dt>Swaps</dt><dd><data value="12">12</data></dd>');
  });

  it("drops a budget wait that has passed", () => {
    const view: ReportView = {
      ...constructed(),
      state: "running",
      progress: { done: 3, total: 12, estimateCalls: 12, nextPriceAt: (NOW - 1) as UnixMs },
    };
    expect(structure(<ReportProgress view={view} now={NOW} />)).not.toContain("Next price");
  });
});
