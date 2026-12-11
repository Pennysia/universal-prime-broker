/**
 * Our own CoinGecko call budget (design 4.3): one sliding minute window and one UTC-day
 * counter per bucket (a bucket is a host origin, plan.ts bucketOf). The report class may use
 * at most 75 % of a minute and 75 % of a day; interactive calls may use it all. A call that
 * cannot run within 2 s is refused with a retry time instead of queueing. Three failures in a
 * row, or a 429, pause the bucket; when a pause expires, one probe call runs before full
 * traffic resumes. Every attempted call counts, errors included (CoinGecko counts them too).
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock, Timers } from "@upb/core/model/runtime";
import { reportShare } from "./plan";
import type { CgPriority } from "./types";

export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;
export const MAX_WAIT_MS = 2_000;
export const PAUSE_MS = 60_000;
export const PROBE_TIMEOUT_MS = 10_000;
export const FAILURES_TO_PAUSE = 3;

export interface BudgetLimits {
  perMinute: number;
  perDay: number | null;
}

export type Acquired =
  | { ok: true; probeId?: number }
  | { ok: false; reason: "budget"; retryAt: UnixMs };

/** What happened to a call that was let through. */
export type CallOutcome =
  | { kind: "ok" }
  | { kind: "failed" }
  | { kind: "rate_limited"; retryAfterMs: number | null }
  /** Answered, but not a host problem (404, plan error): resets the failure streak. */
  | { kind: "answered" };

export interface BudgetRemaining {
  minute: number;
  day: number | null;
  pausedUntil: UnixMs | null;
}

export interface Budget {
  acquire(bucket: string, priority: CgPriority): Promise<Acquired>;
  record(bucket: string, outcome: CallOutcome, probeId?: number): void;
  remaining(bucket: string): BudgetRemaining;
}

interface State {
  calls: number[];
  day: number;
  dayCount: number;
  failures: number;
  pausedUntil: number;
  /** Currently in-flight half-open probe id, or null when none is active. */
  probeId: number | null;
  /** Latest probe issued for the current pause; survives timeout so a late ok still clears it. */
  lastProbeId: number | null;
  probeExpiresAt: number;
}

export function createBudget(limits: BudgetLimits, deps: { clock: Clock; timers: Timers }): Budget {
  const states = new Map<string, State>();
  let nextProbeId = 0;

  const stateOf = (bucket: string, now: number): State => {
    let s = states.get(bucket);
    if (s === undefined) {
      s = {
        calls: [],
        day: Math.floor(now / DAY_MS),
        dayCount: 0,
        failures: 0,
        pausedUntil: 0,
        probeId: null,
        lastProbeId: null,
        probeExpiresAt: 0,
      };
      states.set(bucket, s);
    }
    const day = Math.floor(now / DAY_MS);
    if (day !== s.day) {
      s.day = day;
      s.dayCount = 0;
    }
    while (s.calls.length > 0 && (s.calls[0] ?? 0) <= now - MINUTE_MS) s.calls.shift();
    if (s.probeId !== null && now >= s.probeExpiresAt) {
      s.probeId = null;
      s.probeExpiresAt = 0;
    }
    return s;
  };

  /** 0 when a call may run now, else the earliest time it might. */
  const readyAt = (s: State, priority: CgPriority, now: number): number => {
    if (now < s.pausedUntil) return s.pausedUntil;
    if (s.probeId !== null) return s.probeExpiresAt;
    if (limits.perDay !== null) {
      const dayLimit = priority === "report" ? reportShare(limits.perDay) : limits.perDay;
      if (s.dayCount >= dayLimit) return (s.day + 1) * DAY_MS;
    }
    const limit = priority === "report" ? reportShare(limits.perMinute) : limits.perMinute;
    if (s.calls.length < limit) return 0;
    return (s.calls[s.calls.length - limit] ?? now) + MINUTE_MS;
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      deps.timers.setTimeout(resolve, ms);
    });

  return {
    async acquire(bucket, priority) {
      // A few rounds at most: another caller may take the slot we waited for.
      for (let round = 0; round < 4; round += 1) {
        const now = deps.clock.now();
        const s = stateOf(bucket, now);
        const at = readyAt(s, priority, now);
        if (at === 0) {
          s.calls.push(now);
          s.dayCount += 1;
          if (s.pausedUntil > 0) {
            nextProbeId += 1;
            s.probeId = nextProbeId;
            s.lastProbeId = nextProbeId;
            s.probeExpiresAt = now + PROBE_TIMEOUT_MS;
            return { ok: true, probeId: nextProbeId };
          }
          return { ok: true };
        }
        if (at - now > MAX_WAIT_MS) return { ok: false, reason: "budget", retryAt: unixMs(at) };
        await sleep(at - now);
      }
      const now = deps.clock.now();
      return { ok: false, reason: "budget", retryAt: unixMs(now + MAX_WAIT_MS) };
    },

    record(bucket, outcome, probeId) {
      const now = deps.clock.now();
      const s = stateOf(bucket, now);
      const isCurrentProbe =
        probeId !== undefined && (probeId === s.probeId || probeId === s.lastProbeId);
      const clearProbe = () => {
        s.probeId = null;
        s.lastProbeId = null;
        s.probeExpiresAt = 0;
      };
      if (outcome.kind === "ok" || outcome.kind === "answered") {
        s.failures = 0;
        if (isCurrentProbe) {
          clearProbe();
          s.pausedUntil = 0;
        }
        return;
      }
      if (isCurrentProbe) {
        clearProbe();
        const pauseMs =
          outcome.kind === "rate_limited" ? (outcome.retryAfterMs ?? PAUSE_MS) : PAUSE_MS;
        s.pausedUntil = Math.max(s.pausedUntil, now + pauseMs);
        s.failures = 0;
        return;
      }
      if (outcome.kind === "rate_limited") {
        // Retry-After ≤ 0 or absent already arrives as null: pause the full minute (spike F2).
        s.pausedUntil = Math.max(s.pausedUntil, now + (outcome.retryAfterMs ?? PAUSE_MS));
        clearProbe();
      }
      s.failures += 1;
      if (s.failures >= FAILURES_TO_PAUSE) {
        s.pausedUntil = Math.max(s.pausedUntil, now + PAUSE_MS);
        clearProbe();
        s.failures = 0;
      }
    },

    remaining(bucket) {
      const now = deps.clock.now();
      const s = stateOf(bucket, now);
      return {
        minute: Math.max(0, limits.perMinute - s.calls.length),
        day: limits.perDay === null ? null : Math.max(0, limits.perDay - s.dayCount),
        pausedUntil: now < s.pausedUntil ? unixMs(s.pausedUntil) : null,
      };
    },
  };
}
