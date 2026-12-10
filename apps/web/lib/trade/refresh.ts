/**
 * When the trade screen quotes on its own (design 6.3). The policy is pure: a 10 s cadence,
 * 10/20/40 s after consecutive failures, a re-quote 2 s before the shown book expires (never
 * sooner than 2 s after the last attempt), a short debounce after typing, and no automatic quote
 * while the tab is hidden, after a minute without input, or while an order runs. The timer that
 * follows the plan is the only stateful part, and it takes injected clock and timers.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";

export const REFRESH = {
  cadenceMs: 10_000,
  maxBackoffMs: 40_000,
  /** Re-quote this long before the shown book expires. */
  expiryMarginMs: 2_000,
  /** Never sooner than this after the last attempt. */
  minGapMs: 2_000,
  /** The first quote for new inputs waits this long for typing to settle. */
  debounceMs: 400,
  /** Automatic quotes pause after this long without input. */
  idleMs: 60_000,
} as const;

export interface RefreshSnapshot {
  /** document.visibilityState === "visible". */
  visible: boolean;
  /** The inputs make a quote request. */
  hasRequest: boolean;
  /** An order is running: the screen is locked to it. */
  ordering: boolean;
  /** A quote for the current key is in flight. */
  loading: boolean;
  lastInputAt: UnixMs;
  /** The last quote attempt for the current key; null when there was none. */
  lastAttemptAt: UnixMs | null;
  /** Consecutive failures for the current key. */
  failures: number;
  /** When the shown book expires; null without one. */
  expiresAt: UnixMs | null;
}

export type PauseReason = "no_request" | "hidden" | "ordering" | "loading" | "idle";

export type RefreshPlan = { kind: "at"; at: UnixMs } | { kind: "paused"; reason: PauseReason };

/** 10 s, then 20 s and 40 s after consecutive failures. */
export function refreshDelayMs(failures: number): number {
  const doubled = REFRESH.cadenceMs * 2 ** Math.min(Math.max(0, failures), 8);
  return Math.min(REFRESH.maxBackoffMs, doubled);
}

export function isIdle(lastInputAt: UnixMs, now: UnixMs): boolean {
  return now - lastInputAt >= REFRESH.idleMs;
}

/** When the next automatic quote is due, or why there is none. */
export function planRefresh(s: RefreshSnapshot, now: UnixMs): RefreshPlan {
  if (!s.hasRequest) return { kind: "paused", reason: "no_request" };
  if (s.ordering) return { kind: "paused", reason: "ordering" };
  if (s.loading) return { kind: "paused", reason: "loading" };
  if (!s.visible) return { kind: "paused", reason: "hidden" };
  if (s.lastAttemptAt === null) {
    return { kind: "at", at: (s.lastInputAt + REFRESH.debounceMs) as UnixMs };
  }
  if (isIdle(s.lastInputAt, now)) return { kind: "paused", reason: "idle" };
  const byInterval = s.lastAttemptAt + refreshDelayMs(s.failures);
  const at =
    s.expiresAt === null
      ? byInterval
      : Math.min(
          byInterval,
          Math.max(s.expiresAt - REFRESH.expiryMarginMs, s.lastAttemptAt + REFRESH.minGapMs),
        );
  // Idle may begin before the next quote is due: stop there instead of quoting once more.
  const idleAt = s.lastInputAt + REFRESH.idleMs;
  return at >= idleAt ? { kind: "paused", reason: "idle" } : { kind: "at", at: at as UnixMs };
}

export interface RefreshTimer {
  /** Re-plans from a fresh snapshot: call on every change that feeds the snapshot. */
  poke(): void;
  stop(): void;
}

/** Runs `quote` when the plan says so; one timer at a time. */
export function createRefreshTimer(
  deps: { clock: Clock; timers: Pick<Timers, "setTimeout" | "clearTimeout"> },
  snapshot: () => RefreshSnapshot,
  quote: () => void,
): RefreshTimer {
  let timer: TimerHandle | null = null;
  let stopped = false;
  const clear = () => {
    if (timer !== null) deps.timers.clearTimeout(timer);
    timer = null;
  };
  const poke = () => {
    clear();
    if (stopped) return;
    const plan = planRefresh(snapshot(), deps.clock.now());
    if (plan.kind === "paused") return;
    timer = deps.timers.setTimeout(
      () => {
        timer = null;
        if (!stopped) quote();
      },
      Math.max(0, plan.at - deps.clock.now()),
    );
  };
  return {
    poke,
    stop() {
      stopped = true;
      clear();
    },
  };
}
