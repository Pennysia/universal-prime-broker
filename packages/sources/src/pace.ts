/**
 * A pacing gate per provider (design R5): calls are spaced `intervalMs` apart. A call that
 * would wait longer than `maxWaitMs` (it would run past the quote deadline) is answered
 * `paced` at once instead of queueing; after a 429 every call is `rate_limited` until the
 * back-off ends, so we never retry into a 429. An aborted wait releases its slot, and
 * `"build"` requests acquire ahead of queued `"quote"` requests. Also provides a consecutive-
 * failure circuit breaker for transient 5xx/timeout outages with half-open recovery.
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
export type PacePriority = "quote" | "build";

export interface PaceGate {
  /** Waits for a slot; never throws. Builds acquire ahead of queued quotes. */
  acquire(signal: AbortSignal, maxWaitMs: number, priority?: PacePriority): Promise<PaceOutcome>;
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

interface Waiter {
  priority: PacePriority;
  deadline: number;
  at: number;
  signal: AbortSignal;
  onAbort: () => void;
  handle: TimerHandle | null;
  resolve: (outcome: PaceOutcome) => void;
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

function sortedNumbers(values: readonly number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

export function createPaceGate(limits: PaceLimits, deps: PaceDeps): PaceGate {
  if (!(limits.intervalMs > 0) || !(limits.backOffMs > 0)) {
    throw new RangeError("pace: intervalMs and backOffMs must be > 0");
  }
  /** Past/immediate slot times, ascending; dropped once an interval old. */
  let pastSlots: number[] = [];
  const waiters: Waiter[] = [];
  let blockedUntil = 0;

  const prunePast = (now: number) => {
    pastSlots = pastSlots.filter((slot) => slot + limits.intervalMs > now);
  };

  const addPast = (at: number) => {
    pastSlots.push(at);
    pastSlots.sort((a, b) => a - b);
  };

  const removeWaiter = (w: Waiter) => {
    const i = waiters.indexOf(w);
    if (i >= 0) waiters.splice(i, 1);
  };

  const schedule = (w: Waiter, timers: Timers, now: number) => {
    w.handle = timers.setTimeout(
      () => {
        w.handle = null;
        removeWaiter(w);
        w.signal.removeEventListener("abort", w.onAbort);
        const firedAt = deps.clock.now();
        if (firedAt < blockedUntil) {
          w.resolve("rate_limited");
        } else {
          prunePast(firedAt);
          addPast(firedAt);
          w.resolve("go");
        }
      },
      Math.max(0, w.at - now),
    );
  };

  /** Shifts any quote waiters displaced by a higher-priority build, failing those past deadline. */
  const displaceQuotes = (timers: Timers, now: number) => {
    const occupied = sortedNumbers([
      ...pastSlots,
      ...waiters.filter((w) => w.priority === "build").map((w) => w.at),
    ]);
    const quotes = waiters.filter((w) => w.priority === "quote").sort((a, b) => a.at - b.at);
    for (const q of quotes) {
      const collides = occupied.some((slot) => Math.abs(slot - q.at) < limits.intervalMs);
      if (!collides) {
        occupied.push(q.at);
        occupied.sort((a, b) => a - b);
        continue;
      }
      if (q.handle !== null) {
        timers.clearTimeout(q.handle);
        q.handle = null;
      }
      const next = earliestSlot(occupied, Math.max(now, q.at), limits.intervalMs);
      if (next > q.deadline) {
        removeWaiter(q);
        q.signal.removeEventListener("abort", q.onAbort);
        q.resolve("paced");
      } else {
        q.at = next;
        occupied.push(next);
        occupied.sort((a, b) => a - b);
        schedule(q, timers, now);
      }
    }
  };

  return {
    acquire(signal, maxWaitMs, priority = "quote") {
      const now = deps.clock.now();
      if (signal.aborted) return Promise.resolve("aborted");
      if (now < blockedUntil) return Promise.resolve("rate_limited");
      prunePast(now);
      const relevant =
        priority === "build"
          ? sortedNumbers([
              ...pastSlots,
              ...waiters.filter((w) => w.priority === "build").map((w) => w.at),
            ])
          : sortedNumbers([...pastSlots, ...waiters.map((w) => w.at)]);
      const at = earliestSlot(relevant, now, limits.intervalMs);
      const wait = at - now;
      if (wait > maxWaitMs || (wait > 0 && deps.timers === null)) return Promise.resolve("paced");
      if (wait === 0 || deps.timers === null) {
        addPast(at);
        if (priority === "build" && deps.timers !== null) displaceQuotes(deps.timers, now);
        return Promise.resolve("go");
      }
      const timers = deps.timers;
      return new Promise<PaceOutcome>((resolve) => {
        const waiter: Waiter = {
          priority,
          deadline: now + maxWaitMs,
          at,
          signal,
          onAbort: () => {
            if (waiter.handle !== null) timers.clearTimeout(waiter.handle);
            waiter.handle = null;
            removeWaiter(waiter);
            resolve("aborted");
          },
          handle: null,
          resolve,
        };
        waiters.push(waiter);
        signal.addEventListener("abort", waiter.onAbort, { once: true });
        schedule(waiter, timers, now);
        if (priority === "build") displaceQuotes(timers, now);
      });
    },
    rateLimited(retryAfterMs) {
      const asked = retryAfterMs !== null && retryAfterMs > 0 ? retryAfterMs : limits.backOffMs;
      const pause = Math.min(asked, MAX_BACKOFF_MS);
      blockedUntil = Math.max(blockedUntil, deps.clock.now() + pause);
    },
    held: () => pastSlots.length + waiters.length,
  };
}

/** Default consecutive 5xx/timeout errors before opening the circuit breaker. */
export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 5;
/** Default open-circuit cool-down before allowing a single half-open recovery probe. */
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 15_000;

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  clock: Clock;
  /** Consecutive transient failures before opening; default 5. */
  failureThreshold?: number;
  /** Cool-down duration while open before transitioning to half-open; default 15 s. */
  cooldownMs?: number;
}

export interface CircuitBreaker {
  /** Current state at `clock.now()`. */
  state(): CircuitState;
  /** True when a call may proceed; allows at most one concurrent probe in `half_open`. */
  allow(): boolean;
  /** Resets consecutive failures and closes the breaker. */
  recordSuccess(): void;
  /** Counts a transient failure; opens at threshold or immediately re-opens on probe failure. */
  recordFailure(): void;
  /** Releases an in-flight half-open probe if aborted before an upstream answer arrives. */
  releaseProbe(): void;
  /** Current consecutive failure count. */
  failures(): number;
  /** Epoch ms when an open circuit will move to half-open, or null when not open. */
  openUntil(): number | null;
}

/** True when an upstream failure counts toward the circuit breaker (5xx or timeout/network). */
export function isCircuitFailure(httpStatus: number | null, outcome?: string): boolean {
  if (outcome === "timeout" || outcome === "unavailable") return true;
  return httpStatus !== null && httpStatus >= 500 && httpStatus < 600;
}

export function createCircuitBreaker(options: CircuitBreakerOptions): CircuitBreaker {
  const threshold = options.failureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD;
  const cooldownMs = options.cooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;
  if (!Number.isInteger(threshold) || threshold < 1) {
    throw new RangeError(`circuit: failureThreshold ${threshold} must be a positive integer`);
  }
  if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
    throw new RangeError(`circuit: cooldownMs ${cooldownMs} must be > 0`);
  }
  let consecutiveFailures = 0;
  let openedUntil: number | null = null;
  let probeInFlight = false;

  const state = (): CircuitState => {
    if (openedUntil === null) return "closed";
    return options.clock.now() < openedUntil ? "open" : "half_open";
  };

  return {
    state,
    allow() {
      const current = state();
      if (current === "closed") return true;
      if (current === "open") return false;
      if (probeInFlight) return false;
      probeInFlight = true;
      return true;
    },
    recordSuccess() {
      consecutiveFailures = 0;
      openedUntil = null;
      probeInFlight = false;
    },
    recordFailure() {
      const current = state();
      consecutiveFailures += 1;
      if (current === "half_open" || probeInFlight) {
        probeInFlight = false;
        openedUntil = options.clock.now() + cooldownMs;
        return;
      }
      if (current === "closed" && consecutiveFailures >= threshold) {
        openedUntil = options.clock.now() + cooldownMs;
      }
    },
    releaseProbe() {
      probeInFlight = false;
    },
    failures: () => consecutiveFailures,
    openUntil: () => (state() === "open" ? openedUntil : null),
  };
}
