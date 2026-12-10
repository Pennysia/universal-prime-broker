/**
 * What a report request may ask for (design 2.6, 4.2). Any 32-byte base58 address is accepted,
 * on or off the curve: a report only reads. The plan sets the limits: how many swaps are
 * priced, how far back, and how many signatures discovery may scan. The plan must be resolved
 * first; an unresolved plan is `unavailable` and a rejected key is `plan_error` (fail closed).
 */
import type { PlanProfile, PlanState } from "@upb/coingecko/types";
import { isAddress, type UnixMs, unixMs, type Wallet, wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { PlanId } from "@upb/core/model/report";

export const DAY_MS = 86_400_000;

export interface ReportLimits {
  /** Swaps priced per report (the newest ones in the window). */
  maxSwaps: number;
  /** How far back the window reaches. */
  days: number;
  /** Most successful signatures discovery reads (design 5.2). */
  scanCap: number;
}

/** 10 swaps / 48 h keyless, 50 / 7 days Demo, 200 / 30 days Analyst (design 4.2). */
export const REPORT_LIMITS: Readonly<Record<PlanId, Readonly<ReportLimits>>> = Object.freeze({
  keyless: Object.freeze({ maxSwaps: 10, days: 2, scanCap: 200 }),
  demo: Object.freeze({ maxSwaps: 50, days: 7, scanCap: 200 }),
  analyst: Object.freeze({ maxSwaps: 200, days: 30, scanCap: 1000 }),
});

/**
 * The limits for a resolved plan. The plan profile carries its own report limits; when the two
 * ever disagree, the smaller of each wins, so a drift can only make a report cheaper.
 */
export function limitsFor(profile: Pick<PlanProfile, "id" | "report">): ReportLimits {
  const table = REPORT_LIMITS[profile.id];
  return {
    maxSwaps: Math.min(table.maxSwaps, profile.report.maxSwaps),
    days: Math.min(table.days, profile.report.days),
    scanCap: table.scanCap,
  };
}

/** The window a report reads: the plan's days, ending now. */
export function reportWindow(now: UnixMs, limits: Pick<ReportLimits, "days">) {
  return { from: unixMs(Math.max(0, now - limits.days * DAY_MS)), to: now };
}

/** Any 32-byte base58 address, exactly as sent (no trimming), or null. */
export function parseReportWallet(input: unknown): Wallet | null {
  if (typeof input !== "string" || !isAddress(input)) return null;
  return wallet(input);
}

/** The resolved plan, or the error a report request answers with. */
export function resolvedProfile(state: PlanState): PlanProfile {
  if (state.state === "resolved") return state.profile;
  if (state.state === "unresolved") {
    throw new ApiError("unavailable", "the CoinGecko plan is not resolved yet", {
      reason: "plan_unresolved",
    });
  }
  throw new ApiError("plan_error", "the CoinGecko plan could not be confirmed", {
    reason: state.reason,
  });
}
