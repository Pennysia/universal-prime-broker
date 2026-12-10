/**
 * Report admission (design 2.6): reports share the plan's CoinGecko budget, so new jobs are
 * limited per process by plan: at most 1 running job (2 on Analyst), and at most 10 new
 * reports per hour keyless or on Demo. The router's per-client limit (3/min) runs first; this
 * runs only for a report that would start a new job (reuse and a wallet's running job are
 * free). A refusal says when to retry.
 */
import type { PlanId } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";

export const JOB_CONCURRENCY: Readonly<Record<PlanId, number>> = {
  keyless: 1,
  demo: 1,
  analyst: 2,
};

/** New reports per rolling hour; null = no hourly cap. */
export const REPORTS_PER_HOUR: Readonly<Record<PlanId, number | null>> = {
  keyless: 10,
  demo: 10,
  analyst: null,
};

const HOUR_MS = 3_600_000;
/** What a refusal for a busy job slot suggests (jobs have no fixed end time). */
export const BUSY_RETRY_S = 30;

export type Admitted =
  | { ok: true }
  | { ok: false; scope: "concurrency" | "hourly"; retryAfterS: number };

export interface Admission {
  /** Checks, and on success records, one new report. */
  admit(plan: PlanId, running: number): Admitted;
}

export function createAdmission(clock: Clock): Admission {
  const started: number[] = [];
  return {
    admit(plan, running) {
      const now = clock.now();
      while (started.length > 0 && (started[0] ?? now) <= now - HOUR_MS) started.shift();
      if (running >= JOB_CONCURRENCY[plan]) {
        return { ok: false, scope: "concurrency", retryAfterS: BUSY_RETRY_S };
      }
      const cap = REPORTS_PER_HOUR[plan];
      if (cap !== null && started.length >= cap) {
        const oldest = started[0] ?? now;
        return {
          ok: false,
          scope: "hourly",
          retryAfterS: Math.max(1, Math.ceil((oldest + HOUR_MS - now) / 1000)),
        };
      }
      started.push(now);
      return { ok: true };
    },
  };
}
