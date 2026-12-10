import type { TimerHandle, Timers } from "@upb/core/model/runtime";
import type { FixedClock } from "./clock";

interface Entry {
  id: number;
  at: number;
  every: number | null;
  fn: () => void;
}

export interface FakeTimers extends Timers {
  /** Moves virtual time forward, firing due timers in time order (and the clock, if given). */
  tick(ms: number): void;
  pending(): number;
}

/** Timers on virtual time; nothing runs until tick(). No real sleeps in tests. */
export function fakeTimers(clock?: FixedClock): FakeTimers {
  let now = 0;
  let nextId = 1;
  const entries = new Map<number, Entry>();
  const add = (fn: () => void, ms: number, every: boolean): TimerHandle => {
    const id = nextId++;
    const delay = Math.max(0, ms);
    entries.set(id, { id, at: now + delay, every: every ? Math.max(1, delay) : null, fn });
    return { id };
  };
  const clear = (handle: TimerHandle) => {
    if (typeof handle === "object" && handle !== null && "id" in handle) {
      entries.delete((handle as { id: number }).id);
    }
  };
  return {
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: clear,
    clearInterval: clear,
    pending: () => entries.size,
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let due: Entry | undefined;
        for (const entry of entries.values()) {
          if (entry.at <= end && (due === undefined || entry.at < due.at)) due = entry;
        }
        if (due === undefined) break;
        clock?.advance(due.at - now);
        now = due.at;
        if (due.every === null) entries.delete(due.id);
        else due.at += due.every;
        due.fn();
      }
      clock?.advance(end - now);
      now = end;
    },
  };
}
