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
 * Calls left today that reports may spend on the on-chain host (excluding the daily share
 * reserved for interactive Shop calls), or null when the plan has no day cap. A capped plan
 * whose counter is missing has 0 left.
 */
export function remainingDayBudget(
  profile: Pick<PlanProfile, "budget">,
  counters: readonly CgCounters[],
): number | null {
  const perDay = profile.budget.perDay;
  if (perDay === null) return null;
  const onchain = counters.find((c) => c.host === "onchain");
  if (onchain?.dayRemaining === null || onchain?.dayRemaining === undefined) return 0;
  const reserved = perDay - reportShare(perDay);
  return Math.max(0, onchain.dayRemaining - reserved);
}

/** The most swaps the day budget can price, never above the plan's limit. */
export function shrinkToBudget(maxSwaps: number, dayRemaining: number | null): number {
  if (dayRemaining === null) return maxSwaps;
  return Math.max(0, Math.min(maxSwaps, Math.floor(dayRemaining / PLANNED_CALLS_PER_SWAP)));
}

export interface UpfrontEstimate {
  /** Swaps the report will price: the plan's limit, shrunk to the day budget. */
  swaps: number;
  calls: number;
}

export function upfrontEstimate(
  profile: Pick<PlanProfile, "budget">,
  limits: Pick<ReportLimits, "maxSwaps">,
  counters: readonly CgCounters[],
): UpfrontEstimate {
  const swaps = shrinkToBudget(limits.maxSwaps, remainingDayBudget(profile, counters));
  return { swaps, calls: plannedCalls(swaps) };
}

/** The window planner's count for the swaps actually found, as of `now`. */
export function refinedCalls(
  fills: readonly EstimateFill[],
  profile: Pick<PlanProfile, "reportMethods">,
  now: number,
): number {
  return estimateReportCalls(fills, profile, now).total;
}
