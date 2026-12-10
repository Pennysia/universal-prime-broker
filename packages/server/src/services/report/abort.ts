/**
 * Cancellation for a report job: a pause on the injected timers that ends early on abort, and
 * a wrapper that stops waiting for a chain read once the job is stopped (the read still
 * settles, so its failure is never unhandled).
 */
import type { Timers } from "@upb/core/model/runtime";

/** Resolves after `ms`, or at once when the signal aborts. */
export function pause(timers: Timers, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const onAbort = () => {
      timers.clearTimeout(handle);
      resolve();
    };
    const handle = timers.setTimeout(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      Math.max(0, ms),
    );
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Thrown into a chain read the job no longer waits for (stop() or eviction). */
export class JobStopped extends Error {
  override name = "JobStopped";
}

/** Runs `call` unless the signal has aborted, and stops waiting for it when it aborts. */
export function untilAborted<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new JobStopped());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new JobStopped());
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = () => signal.removeEventListener("abort", onAbort);
    // The abandoned call still settles here, so its failure is never unhandled.
    Promise.resolve()
      .then(call)
      .then(
        (value) => {
          settle();
          resolve(value);
        },
        (thrown: unknown) => {
          settle();
          reject(thrown);
        },
      );
  });
}
