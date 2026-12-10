/**
 * The one line a report shows when it has no normal result: a plan error, a failed job, the
 * data budget reached, no swaps found, or none of them priced. At most one line, by priority.
 */
import { groupThousands } from "@upb/core/format";
import type { ReportView } from "@upb/core/model/report";
import { errorCopy } from "../ui/errors";

export type ReportNoticeKind = "plan_error" | "failed" | "budget" | "empty" | "all_unpriced";

export interface ReportNotice {
  kind: ReportNoticeKind;
  line: string;
  tone: "negative" | "warn" | "neutral";
}

const swaps = (n: number) => (n === 1 ? "1 swap" : `${groupThousands(String(n))} swaps`);

export function reportNotice(view: ReportView): ReportNotice | null {
  if (view.error === "plan_error") {
    return { kind: "plan_error", line: "CoinGecko plan error: no references.", tone: "negative" };
  }
  if (view.state === "failed") {
    const line = view.error === null ? "Report failed." : errorCopy(view.error, "read").line;
    return { kind: "failed", line, tone: "negative" };
  }
  const budget = view.summary?.unpriced.budget ?? 0;
  if (budget > 0 || view.error === "budget_exhausted") {
    const line =
      budget > 0 ? `Budget reached: ${swaps(budget)} unpriced.` : "Budget reached for now.";
    return { kind: "budget", line, tone: "warn" };
  }
  if (view.state !== "done") return null;
  if (view.rows.length === 0) {
    const days = view.summary?.limits.days ?? null;
    const line = days === null ? "No swaps found." : `No swaps in the last ${days} days.`;
    return { kind: "empty", line, tone: "neutral" };
  }
  const priced = view.summary?.priced ?? view.rows.filter((r) => r.reference !== null).length;
  if (priced === 0) return { kind: "all_unpriced", line: "No swap could be priced.", tone: "warn" };
  return null;
}
