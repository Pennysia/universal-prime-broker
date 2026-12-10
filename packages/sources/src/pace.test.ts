import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createPaceGate, JUPITER_KEYLESS_PACE, MAX_BACKOFF_MS, type PaceOutcome } from "./pace";

const limits = { intervalMs: 2_000, backOffMs: 10_000 };

function setup() {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const gate = createPaceGate(limits, { clock, timers });
  return { clock, timers, gate };
}

const live = () => new AbortController().signal;

describe("createPaceGate", () => {
  it("lets the first call go at once and spaces the next by the interval", async () => {
    const { gate, timers } = setup();
    expect(await gate.acquire(live(), 1_000)).toBe("go");
    let second: PaceOutcome | null = null;
    void gate.acquire(live(), 5_000).then((o) => {
      second = o;
    });
    timers.tick(1_999);
    await Promise.resolve();
    expect(second).toBeNull();
    timers.tick(1);
    await Promise.resolve();
    expect(second).toBe("go");
  });

  it("answers paced instead of queueing past the caller's wait limit", async () => {
    const { gate, timers } = setup();
    expect(await gate.acquire(live(), 1_000)).toBe("go");
    expect(await gate.acquire(live(), 1_000)).toBe("paced");
    expect(timers.pending()).toBe(0);
    timers.tick(2_000);
    expect(await gate.acquire(live(), 0)).toBe("go");
  });

  it("releases the slot of an aborted wait", async () => {
    const { gate, timers } = setup();
    await gate.acquire(live(), 0);
    const controller = new AbortController();
    const waiting = gate.acquire(controller.signal, 5_000);
    controller.abort();
    expect(await waiting).toBe("aborted");
    expect(timers.pending()).toBe(0);
    // The freed slot (t + 2 s) goes to the next caller, not t + 4 s.
    const next = gate.acquire(live(), 2_000);
    timers.tick(2_000);
    expect(await next).toBe("go");
  });

  it("gives a slot freed between two reserved slots to the next caller", async () => {
    const { gate, timers } = setup();
    await gate.acquire(live(), 0); // t = 0
    const controller = new AbortController();
    const second = gate.acquire(controller.signal, 5_000); // t = 2 s
    const third = gate.acquire(live(), 5_000); // t = 4 s
    controller.abort();
    expect(await second).toBe("aborted");
    // The gap at t = 2 s fits before the slot at 4 s, so this call does not wait until 6 s.
    const next = gate.acquire(live(), 2_000);
    timers.tick(2_000);
    expect(await next).toBe("go");
    timers.tick(2_000);
    expect(await third).toBe("go");
  });

  it("drops slots once they are an interval old", async () => {
    const { gate, clock } = setup();
    for (let i = 0; i < 5; i++) {
      expect(await gate.acquire(live(), 0)).toBe("go");
      clock.advance(2_000);
    }
    expect(gate.held()).toBe(1);
  });

  it("refuses an already aborted signal without taking a slot", async () => {
    const { gate } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await gate.acquire(controller.signal, 1_000)).toBe("aborted");
    expect(await gate.acquire(live(), 0)).toBe("go");
  });

  it("answers rate_limited during the back-off, then lets calls through", async () => {
    const { gate, clock } = setup();
    gate.rateLimited(3_000);
    expect(await gate.acquire(live(), 10_000)).toBe("rate_limited");
    clock.advance(3_000);
    expect(await gate.acquire(live(), 0)).toBe("go");
    gate.rateLimited(null);
    clock.advance(9_999);
    expect(await gate.acquire(live(), 10_000)).toBe("rate_limited");
  });

  it("keeps the longer back-off when a shorter Retry-After follows", async () => {
    const { gate, clock } = setup();
    gate.rateLimited(10_000);
    gate.rateLimited(1_000);
    clock.advance(5_000);
    expect(await gate.acquire(live(), 0)).toBe("rate_limited");
    clock.advance(5_000);
    expect(await gate.acquire(live(), 0)).toBe("go");
  });

  it("caps a Retry-After of days or decades at MAX_BACKOFF_MS", async () => {
    const { gate, clock } = setup();
    gate.rateLimited(999_999_000);
    clock.advance(MAX_BACKOFF_MS - 1);
    expect(await gate.acquire(live(), 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(live(), 0)).toBe("go");
  });

  it("turns a queued call into rate_limited when a 429 lands while it waits", async () => {
    const { gate, timers } = setup();
    await gate.acquire(live(), 0);
    const waiting = gate.acquire(live(), 5_000);
    gate.rateLimited(5_000);
    timers.tick(2_000);
    expect(await waiting).toBe("rate_limited");
  });

  it("never waits without timers", async () => {
    const clock = fixedClock();
    const gate = createPaceGate(JUPITER_KEYLESS_PACE, { clock, timers: null });
    expect(await gate.acquire(live(), 5_000)).toBe("go");
    expect(await gate.acquire(live(), 5_000)).toBe("paced");
    clock.advance(2_000);
    expect(await gate.acquire(live(), 0)).toBe("go");
  });

  it("refuses limits that would never space calls", () => {
    const clock = fixedClock();
    expect(() => createPaceGate({ intervalMs: 0, backOffMs: 1 }, { clock, timers: null })).toThrow(
      RangeError,
    );
  });
});
