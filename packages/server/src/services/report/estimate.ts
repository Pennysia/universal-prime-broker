/**
 * The call estimate and the budget shrink (design 4.3, M15). Before the job starts, the swaps
 * are not known yet, so the estimate returned with the report id is the planned cost of the
 * plan's swap limit: per swap at most two mints' pools and two candle calls (the pair or the
 * sell USD leg, and the buy USD leg). The swap count is shrunk to what the remaining day budget
 * can pay for, instead of refusing. Once discovery has found the swaps, the window planner
 * gives the refined count (deduplicated pools and shared candle cells) with the same clock
 * reading that pricing uses.
 */
import { reportShare } from "@upb/coingecko/plan";
import { type EstimateFill, estimateReportCalls } from "@upb/coingecko/reference/plan-windows";
import type { CgCounters, PlanProfile } from "@upb/coingecko/types";
import type { ReportLimits } from "./request";

/** Two pools calls (one per mint, before the 1 h cache helps) and two candle calls. */
export const PLANNED_CALLS_PER_SWAP = 4;

export function plannedCalls(swaps: number): number {
  return swaps * PLANNED_CALLS_PER_SWAP;
}

/**
 * Calls left today on the host the report uses (candles and pools are on-chain calls), or
 * null when the plan has no day cap. A capped plan whose counter is missing has 0 left.
 */
export function remainingDayBudget(
  profile: Pick<PlanProfile, "budget">,
  counters: readonly CgCounters[],
): number | null {
  if (profile.budget.perDay === null) return null;
  const onchain = counters.find((c) => c.host === "onchain");
  return Math.max(0, onchain?.dayRemaining ?? 0);
}

/** The most swaps the day budget can price, never above the plan's limit. */
export function shrinkToBudget(maxSwaps: number, dayRemaining: number | null): number {
  if (dayRemaining === null) return maxSwaps;
  return Math.max(0, Math.min(maxSwaps, Math.floor(dayRemaining / PLANNED_CALLS_PER_SWAP)));
}

/** Minutes the calls take at the report's share (75 %) of the plan's per-minute budget. */
export function minutesFor(calls: number, profile: Pick<PlanProfile, "budget">): number {
  return Math.ceil(calls / reportShare(profile.budget.perMinute));
}

export interface UpfrontEstimate {
  /** Swaps the report will price: the plan's limit, shrunk to the day budget. */
  swaps: number;
  calls: number;
  minutes: number;
}

export function upfrontEstimate(
  profile: Pick<PlanProfile, "budget">,
  limits: Pick<ReportLimits, "maxSwaps">,
  counters: readonly CgCounters[],
): UpfrontEstimate {
  const swaps = shrinkToBudget(limits.maxSwaps, remainingDayBudget(profile, counters));
  const calls = plannedCalls(swaps);
  return { swaps, calls, minutes: minutesFor(calls, profile) };
}

/** The window planner's count for the swaps actually found, as of `now`. */
export function refinedCalls(
  fills: readonly EstimateFill[],
  profile: Pick<PlanProfile, "reportMethods">,
  now: number,
): number {
  return estimateReportCalls(fills, profile, now).total;
}
