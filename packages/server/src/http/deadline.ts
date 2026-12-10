/**
 * Every route runs under its own deadline. The handler gets one signal that aborts on the
 * deadline or when the client goes away (AbortSignal.any), so upstream calls given that signal
 * stop too. The answer does not wait for a handler that ignores its signal: the deadline wins
 * the race and the request is a 504 deadline_exceeded.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Timers } from "@upb/core/model/runtime";

export function deadlineError(): ApiError {
  return new ApiError("deadline_exceeded", "route deadline passed");
}

/**
 * Runs `work` with a signal that aborts after `ms` or when `request` aborts. Resolves with the
 * work's value, or rejects with deadline_exceeded when the signal fires first.
 */
export async function runWithDeadline<T>(
  request: AbortSignal,
  ms: number,
  timers: Timers,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) throw new RangeError("deadline: ms must be > 0");
  const timeout = new AbortController();
  const signal = AbortSignal.any([request, timeout.signal]);
  const handle = timers.setTimeout(
    () => timeout.abort(new DOMException("route deadline", "TimeoutError")),
    ms,
  );
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(deadlineError());
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work(signal), aborted]);
  } catch (thrown) {
    throw signal.aborted ? deadlineError() : thrown;
  } finally {
    timers.clearTimeout(handle);
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  }
}
