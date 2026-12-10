/**
 * The report screen's store (framework-free, for useSyncExternalStore): polls GET
 * /reports/:id while the job is queued or running, waits for the budget when the job says when
 * its next price may run, and backs off on retryable errors. A finished report with `pending`
 * rows is polled slowly (each GET lets the server re-price them, design 4.4 step 4) until none
 * is pending. Polling stops for good once the report is finished with no pending row, on an
 * error that retrying cannot fix, or after too many failures in a row. Rows already shown stay
 * on screen through errors.
 */
import { type AnyErrorCode, errorCodeOf } from "@upb/core/contract/errors";
import type { UnixMs } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import { isRetryable } from "../ui/errors";

export const POLL = {
  /** Between polls while the job runs. */
  intervalMs: 2_000,
  /** After the 1st, 2nd, … consecutive failure. */
  backoffMs: [2_000, 4_000, 8_000, 16_000, 30_000],
  /** The longest single wait, budget waits included. */
  maxWaitMs: 30_000,
  /** Between polls of a finished report while a row is still `pending`. */
  pendingMs: 15_000,
  /** Consecutive failures before polling stops. */
  maxFailures: 8,
} as const;

export type ReportPhase = "loading" | "polling" | "done" | "stopped";

export interface ReportStoreState {
  view: ReportView | null;
  /** The last poll's error; cleared by the next good answer. */
  error: AnyErrorCode | null;
  phase: ReportPhase;
  failures: number;
  /** When the next poll runs, or null when none is scheduled. */
  nextPollAt: UnixMs | null;
}

export interface ReportStoreDeps {
  load(reportId: string, signal: AbortSignal): Promise<ReportView>;
  clock: Clock;
  timers: Pick<Timers, "setTimeout" | "clearTimeout">;
}

export interface ReportStore {
  get(): ReportStoreState;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
}

export const finished = (view: ReportView) => view.state === "done" || view.state === "failed";

/** A row whose market reference is not final yet; the server re-prices it on a later poll. */
export const hasPending = (view: ReportView) =>
  view.rows.some((row) => row.unpricedReason === "pending");

/** Nothing left to poll for: the job is finished and no row is pending. */
export const settled = (view: ReportView) => finished(view) && !hasPending(view);

/** The wait before the next poll of a running job: the interval, or until the budget frees. */
export function nextDelay(view: ReportView, now: UnixMs): number {
  const until = view.progress.nextPriceAt === null ? 0 : view.progress.nextPriceAt - now;
  return Math.min(POLL.maxWaitMs, Math.max(POLL.intervalMs, until));
}

export function backoff(failures: number): number {
  const steps = POLL.backoffMs;
  return steps[Math.min(failures, steps.length) - 1] ?? POLL.maxWaitMs;
}

export function createReportStore(reportId: string, deps: ReportStoreDeps): ReportStore {
  let state: ReportStoreState = {
    view: null,
    error: null,
    phase: "loading",
    failures: 0,
    nextPollAt: null,
  };
  const listeners = new Set<() => void>();
  let timer: TimerHandle | null = null;
  let controller: AbortController | null = null;
  let running = false;

  const set = (patch: Partial<ReportStoreState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const schedule = (delay: number) => {
    set({ nextPollAt: (deps.clock.now() + delay) as UnixMs });
    timer = deps.timers.setTimeout(() => {
      timer = null;
      poll();
    }, delay);
  };

  const poll = () => {
    if (!running) return;
    const current = new AbortController();
    controller = current;
    deps.load(reportId, current.signal).then(
      (view) => {
        if (!running || controller !== current) return;
        controller = null;
        if (settled(view)) {
          running = false;
          set({ view, error: null, failures: 0, phase: "done", nextPollAt: null });
          return;
        }
        if (finished(view)) {
          set({ view, error: null, failures: 0, phase: "done" });
          schedule(POLL.pendingMs);
          return;
        }
        set({ view, error: null, failures: 0, phase: "polling" });
        schedule(nextDelay(view, deps.clock.now()));
      },
      (error: unknown) => {
        if (!running || controller !== current || current.signal.aborted) return;
        controller = null;
        const code = errorCodeOf(error) ?? "internal";
        const failures = state.failures + 1;
        if (!isRetryable(code) || failures >= POLL.maxFailures) {
          running = false;
          set({ error: code, failures, phase: "stopped", nextPollAt: null });
          return;
        }
        const phase = state.view === null ? "loading" : finished(state.view) ? "done" : "polling";
        set({ error: code, failures, phase });
        schedule(backoff(failures));
      },
    );
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      if (running || (state.view !== null && settled(state.view))) return;
      running = true;
      poll();
    },
    stop() {
      running = false;
      if (timer !== null) deps.timers.clearTimeout(timer);
      timer = null;
      controller?.abort();
      controller = null;
      if (state.nextPollAt !== null) set({ nextPollAt: null });
    },
  };
}
