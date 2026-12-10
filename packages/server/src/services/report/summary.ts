/**
 * The report summary (design 3.6): core's summarize over the rows, with what the scan saw,
 * the plan, the window and the limits the report ran under. Every total is null when no row
 * contributes (never $0.00); priced counts, unpriced reasons and methods come from the rows.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { FillRow, PlanId, ReportSummary } from "@upb/core/model/report";
import { summarize } from "@upb/core/summary";
import type { ReportDiscovery } from "./discover";

export interface SummaryInput {
  rows: readonly FillRow[];
  discovery: Pick<ReportDiscovery, "scanned" | "skipped" | "swaps" | "overLimit">;
  plan: PlanId;
  window: { from: UnixMs; to: UnixMs };
  /** The limits the report ran under (the swap limit after the budget shrink). */
  limits: { maxSwaps: number; days: number };
}

export function reportSummary(input: SummaryInput): ReportSummary {
  const { discovery } = input;
  return summarize(input.rows, {
    scanned: {
      signatures: discovery.scanned,
      // Every swap found in the window, including those over the swap limit (the job leaves
      // out a kept swap whose mint could not be read: it has no row to show).
      swaps: discovery.swaps.length + discovery.overLimit,
      skipped: { ...discovery.skipped },
    },
    plan: input.plan,
    window: { ...input.window },
    limits: { ...input.limits },
  });
}
