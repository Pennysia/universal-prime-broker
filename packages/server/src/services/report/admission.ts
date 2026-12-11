/**
 * Report admission (design 2.6): reports share the plan's CoinGecko budget, so new jobs are
 * limited per process by plan: at most 1 running job (2 on Analyst), a process-wide rolling
 * hourly cap (10 keyless/Demo, 60 Analyst), and a per-client rolling hourly cap when a client
 * key is provided. The router's per-client limit (3/min) runs first; this runs only for a
 * report that would start a new job (reuse and a wallet's running job are free). A refusal
 * says when to retry.
 */
import type { PlanId } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";

export const JOB_CONCURRENCY: Readonly<Record<PlanId, number>> = {
  keyless: 1,
  demo: 1,
  analyst: 2,
};

/** New reports per rolling hour (process-wide). */
export const REPORTS_PER_HOUR: Readonly<Record<PlanId, number>> = {
  keyless: 10,
  demo: 10,
  analyst: 60,
};

/** New reports per rolling hour for a single client key. */
export const CLIENT_REPORTS_PER_HOUR: Readonly<Record<PlanId, number>> = {
  keyless: 5,
  demo: 5,
  analyst: 20,
};

const HOUR_MS = 3_600_000;
const MAX_CLIENTS = 10_000;
/** What a refusal for a busy job slot suggests (jobs have no fixed end time). */
export const BUSY_RETRY_S = 30;

export type Admitted =
  | { ok: true }
  | { ok: false; scope: "concurrency" | "hourly" | "client_hourly"; retryAfterS: number };

export interface Admission {
  /** Checks, and on success records, one new report. */
  admit(plan: PlanId, running: number, client?: string): Admitted;
}

function pruneWindow(times: number[], now: number): void {
  while (times.length > 0 && (times[0] ?? now) <= now - HOUR_MS) times.shift();
}

function retryAfterS(times: readonly number[], now: number): number {
  const oldest = times[0] ?? now;
  return Math.max(1, Math.ceil((oldest + HOUR_MS - now) / 1000));
}

export function createAdmission(clock: Clock): Admission {
  const started: number[] = [];
  const byClient = new Map<string, number[]>();

  const sweepClients = (now: number) => {
    for (const [key, list] of byClient) {
      pruneWindow(list, now);
      if (list.length === 0) byClient.delete(key);
    }
    while (byClient.size >= MAX_CLIENTS) {
      const oldest = byClient.keys().next();
      if (oldest.done === true) break;
      byClient.delete(oldest.value);
    }
  };

  return {
    admit(plan, running, client) {
      const now = clock.now();
      pruneWindow(started, now);
      if (running >= JOB_CONCURRENCY[plan]) {
        return { ok: false, scope: "concurrency", retryAfterS: BUSY_RETRY_S };
      }
      if (client !== undefined) {
        const list = byClient.get(client);
        if (list !== undefined) {
          pruneWindow(list, now);
          if (list.length === 0) {
            byClient.delete(client);
          } else if (list.length >= CLIENT_REPORTS_PER_HOUR[plan]) {
            return { ok: false, scope: "client_hourly", retryAfterS: retryAfterS(list, now) };
          }
        }
      }
      const cap = REPORTS_PER_HOUR[plan];
      if (started.length >= cap) {
        return { ok: false, scope: "hourly", retryAfterS: retryAfterS(started, now) };
      }
      started.push(now);
      if (client !== undefined) {
        const list = byClient.get(client) ?? [];
        byClient.delete(client);
        if (byClient.size >= MAX_CLIENTS) sweepClients(now);
        list.push(now);
        byClient.set(client, list);
      }
      return { ok: true };
    },
  };
}
