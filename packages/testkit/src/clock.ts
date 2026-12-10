import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";

export interface FixedClock extends Clock {
  advance(ms: number): UnixMs;
  set(t: number): void;
}

/** A clock that only moves when told to. */
export function fixedClock(start: number = Date.UTC(2026, 11, 10, 12, 0, 0)): FixedClock {
  let t = unixMs(start);
  return {
    now: () => t,
    advance(ms) {
      t = unixMs(t + ms);
      return t;
    },
    set(next) {
      t = unixMs(next);
    },
  };
}
