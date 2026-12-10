/**
 * Limits shared by every client of one route: requests per minute, per hour, and how many may
 * run at once. They protect the upstream budgets (CoinGecko, RPC, providers) whatever the
 * client identity is. A request is admitted only if every limit has room, and only then are
 * tokens taken. A concurrency slot is held until the work itself settles, whether it returns
 * or throws: a handler that ignores its signal and runs past its deadline keeps its slot after
 * the client has had its 504, so the cap bounds work in progress, not answers in progress. A
 * backstop frees a slot whose work never settles.
 */
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";

export interface GlobalLimit {
  perMinute?: number;
  perHour?: number;
  concurrency?: number;
}

export type Admission =
  | { ok: true; release(): void }
  | { ok: false; reason: "concurrency" | "minute" | "hour"; retryAfterS: number };

export interface GlobalLimiter {
  admit(routeKey: string, limit: GlobalLimit): Admission;
  /** Slots in use for a route (for tests and /internal/status). */
  inUse(routeKey: string): number;
}

interface Window {
  /** Requests left, fixed point: one request = periodMs units; refills 1 unit per ms per rate. */
  units: number;
  at: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function positive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError(`global limit: ${name} must be an integer ≥ 1`);
  }
}

/** Units in a window of `rate` requests per `periodMs`, refilled to now (not stored). */
function level(window: Window | undefined, rate: number, periodMs: number, now: number): number {
  const capacity = rate * periodMs;
  if (window === undefined) return capacity;
  return Math.min(capacity, window.units + Math.max(0, now - window.at) * rate);
}

export function createGlobalLimiter(options: { clock: Clock }): GlobalLimiter {
  const { clock } = options;
  const windows = new Map<string, Window>();
  const slots = new Map<string, number>();

  return {
    inUse: (routeKey) => slots.get(routeKey) ?? 0,
    admit(routeKey, limit) {
      positive("perMinute", limit.perMinute);
      positive("perHour", limit.perHour);
      positive("concurrency", limit.concurrency);
      const now = clock.now();
      const running = slots.get(routeKey) ?? 0;
      if (limit.concurrency !== undefined && running >= limit.concurrency) {
        return { ok: false, reason: "concurrency", retryAfterS: 1 };
      }
      const periods = [
        { name: "minute" as const, rate: limit.perMinute, periodMs: MINUTE_MS },
        { name: "hour" as const, rate: limit.perHour, periodMs: HOUR_MS },
      ];
      const next: [string, Window][] = [];
      for (const { name, rate, periodMs } of periods) {
        if (rate === undefined) continue;
        const key = `${routeKey}\n${name}`;
        const units = level(windows.get(key), rate, periodMs, now);
        if (units < periodMs) {
          const retryAfterS = Math.max(1, Math.ceil((periodMs - units) / rate / 1000));
          return { ok: false, reason: name, retryAfterS };
        }
        next.push([key, { units: units - periodMs, at: now }]);
      }
      for (const [key, window] of next) windows.set(key, window);
      slots.set(routeKey, running + 1);
      let released = false;
      return {
        ok: true,
        release() {
          if (released) return;
          released = true;
          const left = (slots.get(routeKey) ?? 1) - 1;
          if (left <= 0) slots.delete(routeKey);
          else slots.set(routeKey, left);
        },
      };
    },
  };
}

export interface HoldOptions {
  timers: Timers;
  /** How long held work may run on after the answer before its slot is freed anyway. */
  maxOverrunMs: number;
  /** Called once if the backstop frees a slot (the work is still running). */
  onOverrun(): void;
}

/** Marks the promise whose settlement frees the slot; returns it unchanged. */
export type Hold = <W>(task: Promise<W>) => Promise<W>;

/**
 * Runs `run` holding the admission's slot. When `run` passes its work to `hold`, the slot is
 * kept until that work settles, even if `run` settled first (a deadline won the race), but no
 * longer than `maxOverrunMs` after `run` settled. Without `hold`, the slot is freed when `run`
 * settles.
 */
export async function withAdmission<T>(
  admission: { release(): void },
  run: (hold: Hold) => Promise<T>,
  options: HoldOptions,
): Promise<T> {
  let held: Promise<unknown> | null = null;
  let settled = false;
  const hold: Hold = (task) => {
    held = task;
    const mark = () => {
      settled = true;
    };
    task.then(mark, mark);
    return task;
  };
  try {
    return await run(hold);
  } finally {
    const pending = held as Promise<unknown> | null;
    if (pending === null || settled) {
      admission.release();
    } else {
      const backstop: TimerHandle = options.timers.setTimeout(() => {
        admission.release();
        options.onOverrun();
      }, options.maxOverrunMs);
      const done = () => {
        options.timers.clearTimeout(backstop);
        admission.release();
      };
      pending.then(done, done);
    }
  }
}
