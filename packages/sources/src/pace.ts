/**
 * A pacing gate per provider (design R5): calls are spaced `intervalMs` apart. A call that
 * would wait longer than `maxWaitMs` (it would run past the quote deadline) is answered
 * `paced` at once instead of queueing; after a 429 every call is `rate_limited` until the
 * back-off ends, so we never retry into a 429. An aborted wait releases its slot.
 */
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";

export interface PaceLimits {
  /** Minimum spacing between two calls. */
  intervalMs: number;
  /** Back-off after a 429 when the provider gives no Retry-After. */
  backOffMs: number;
}

/** Jupiter keyless: 0.5 req/s on one shared budget (developers.jup.ag portal/rate-limits). */
export const JUPITER_KEYLESS_PACE: Readonly<PaceLimits> = { intervalMs: 2_000, backOffMs: 10_000 };
/** Jupiter with a Free key: 1 req/s. */
export const JUPITER_KEYED_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };
/** Raptor publishes no limit; 2 req/s is our own ceiling. */
export const RAPTOR_PACE: Readonly<PaceLimits> = { intervalMs: 500, backOffMs: 10_000 };
/** Raydium Trade API: 120 quotes/min and 60 builds/min per IP (docs.raydium.io trade-api). */
export const RAYDIUM_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

/**
 * The longest back-off one 429 can impose. Retry-After may name up to 999,999 s or any future
 * date; without a cap a single answer could take a provider out of the book until a restart.
 */
export const MAX_BACKOFF_MS = 60_000;

/** How long a quote may wait for its slot (the fan-out deadline is 3 s) and a build. */
export const QUOTE_MAX_WAIT_MS = 1_000;
export const BUILD_MAX_WAIT_MS = 4_000;

export type PaceOutcome = "go" | "paced" | "rate_limited" | "aborted";

export interface PaceGate {
  /** Waits for a slot; never throws. */
  acquire(signal: AbortSignal, maxWaitMs: number): Promise<PaceOutcome>;
  /** Records a 429: no call goes out for `retryAfterMs` (or the default back-off), at most
   * MAX_BACKOFF_MS. */
  rateLimited(retryAfterMs: number | null): void;
  /** Slots still reserved; slots an interval old are dropped, so this stays bounded. */
  held(): number;
}

export interface PaceDeps {
  clock: Clock;
  /** Without timers the gate never waits: a call that cannot go now is `paced`. */
  timers: Timers | null;
}

/** The earliest t ≥ from at least `interval` away from every reserved slot. */
function earliestSlot(slots: readonly number[], from: number, interval: number): number {
  let t = from;
  for (const slot of slots) {
    if (t + interval <= slot) break;
    if (slot + interval > t) t = slot + interval;
  }
  return t;
}

export function createPaceGate(limits: PaceLimits, deps: PaceDeps): PaceGate {
  if (!(limits.intervalMs > 0) || !(limits.backOffMs > 0)) {
    throw new RangeError("pace: intervalMs and backOffMs must be > 0");
  }
  /** Reserved slot times, ascending; past slots stay until they are an interval old. */
  let slots: number[] = [];
  let blockedUntil = 0;

  const release = (slot: number) => {
    const i = slots.indexOf(slot);
    if (i >= 0) slots.splice(i, 1);
  };

  return {
    acquire(signal, maxWaitMs) {
      const now = deps.clock.now();
      if (signal.aborted) return Promise.resolve("aborted");
      if (now < blockedUntil) return Promise.resolve("rate_limited");
      slots = slots.filter((slot) => slot + limits.intervalMs > now);
      const at = earliestSlot(slots, now, limits.intervalMs);
      const wait = at - now;
      if (wait > maxWaitMs || (wait > 0 && deps.timers === null)) return Promise.resolve("paced");
      slots.push(at);
      slots.sort((a, b) => a - b);
      if (wait === 0 || deps.timers === null) return Promise.resolve("go");
      const timers = deps.timers;
      return new Promise<PaceOutcome>((resolve) => {
        let handle: TimerHandle | null = null;
        const onAbort = () => {
          if (handle !== null) timers.clearTimeout(handle);
          release(at);
          resolve("aborted");
        };
        signal.addEventListener("abort", onAbort, { once: true });
        handle = timers.setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          if (deps.clock.now() < blockedUntil) {
            release(at);
            resolve("rate_limited");
          } else {
            resolve("go");
          }
        }, wait);
      });
    },
    rateLimited(retryAfterMs) {
      const asked = retryAfterMs !== null && retryAfterMs > 0 ? retryAfterMs : limits.backOffMs;
      const pause = Math.min(asked, MAX_BACKOFF_MS);
      blockedUntil = Math.max(blockedUntil, deps.clock.now() + pause);
    },
    held: () => slots.length,
  };
}
