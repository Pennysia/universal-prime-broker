/** The progress line's figures, from the report view (null = not known yet). */
import type { UnixMs } from "@upb/core/model/amount";
import type { ReportState, ReportView } from "@upb/core/model/report";

export interface ProgressFigures {
  state: ReportState;
  /** Signatures read from the wallet's history. */
  scanned: number | null;
  /** Swaps found among them. */
  found: number | null;
  /** Swaps with a reference. */
  priced: number | null;
  /** Swaps priced or given a reason so far. */
  done: number;
  /** Ms until the budget lets the next price run; null when not waiting. */
  budgetWaitMs: number | null;
  /** The planner's call estimate. */
  estimateCalls: number;
}

export function progressFigures(view: ReportView, now: UnixMs): ProgressFigures {
  const { progress, summary } = view;
  const running = view.state === "queued" || view.state === "running";
  const wait = progress.nextPriceAt === null ? null : progress.nextPriceAt - now;
  return {
    state: view.state,
    scanned: summary?.scanned.signatures ?? null,
    found: progress.total ?? summary?.scanned.swaps ?? null,
    priced: summary?.priced ?? null,
    done: progress.done,
    budgetWaitMs: running && wait !== null && wait > 0 ? wait : null,
    estimateCalls: progress.estimateCalls,
  };
}

export function stateLabel(state: ReportState): string {
  switch (state) {
    case "queued":
      return "Queued";
    case "running":
      return "Running";
    case "done":
      return "Done";
    case "failed":
      return "Failed";
  }
}
