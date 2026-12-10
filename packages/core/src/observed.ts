/**
 * Ages of observed values. An unknown age is never usable: a value whose source gives no time
 * can be shown ("age unknown") but never passes a gate.
 */
import type { UnixMs } from "./model/amount";
import type { Observed } from "./model/observed";

/**
 * How far in the future a source's own time may be (clock skew) and still count. A value
 * stamped further ahead than this is refused rather than treated as fresh forever.
 */
export const MAX_FUTURE_SKEW_MS = 30_000;

/** now − observedAt in ms; null when the source gives no time. Negative under clock skew. */
export function ageMs(o: Observed<unknown>, now: UnixMs): number | null {
  return o.observedAt === null ? null : now - o.observedAt;
}

/**
 * True when `o` exists, its age is known and at most `maxAgeMs`, and it is not stamped more
 * than MAX_FUTURE_SKEW_MS ahead of `now`. Callers name `maxAgeMs` from MAX_AGE_MS.
 */
export function usable<T>(o: Observed<T> | null, now: UnixMs, maxAgeMs: number): o is Observed<T> {
  if (o === null) return false;
  const age = ageMs(o, now);
  return age !== null && age <= maxAgeMs && age >= -MAX_FUTURE_SKEW_MS;
}
