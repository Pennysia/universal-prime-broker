import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  createCircuitBreaker,
  createPaceGate,
  DEFAULT_CIRCUIT_COOLDOWN_MS,
  DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  isCircuitFailure,
  JUPITER_KEYLESS_PACE,
  MAX_BACKOFF_MS,
  type PaceOutcome,
} from "./pace";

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

  it("lets a build acquire ahead of queued quotes and fails displaced quotes past deadline", async () => {
    const { gate, timers } = setup();
    const order: string[] = [];
    // Quote 1 goes immediately at t = 0.
    expect(await gate.acquire(live(), 0, "quote")).toBe("go");
    // Quote 2 queues at t = 2 s (deadline 5 s); Quote 3 queues at t = 4 s (deadline 5 s).
    const q2 = gate.acquire(live(), 5_000, "quote").then((o) => {
      order.push(`q2:${o}`);
      return o;
    });
    const q3 = gate.acquire(live(), 5_000, "quote").then((o) => {
      order.push(`q3:${o}`);
      return o;
    });
    // Build arrives at t = 0: preempts both quotes to take t = 2 s; q2 shifts to 4 s;
    // q3 would move to 6 s (> 5 s deadline) so it fails as paced immediately.
    const b1 = gate.acquire(live(), 4_000, "build").then((o) => {
      order.push(`b1:${o}`);
      return o;
    });
    expect(await q3).toBe("paced");
    expect(timers.pending()).toBe(2);

    timers.tick(2_000);
    expect(await b1).toBe("go");
    timers.tick(2_000);
    expect(await q2).toBe("go");
    expect(order).toEqual(["q3:paced", "b1:go", "q2:go"]);
    expect(timers.pending()).toBe(0);
  });

  it("runs multiple builds FIFO ahead of queued quotes and cleans up aborted builds", async () => {
    const { gate, timers } = setup();
    const order: string[] = [];
    await gate.acquire(live(), 0); // t = 0
    const quote = gate.acquire(live(), 6_000, "quote").then((o) => {
      order.push(`q:${o}`);
      return o;
    });
    const b1 = gate.acquire(live(), 4_000, "build").then((o) => {
      order.push(`b1:${o}`);
      return o;
    });
    const abortB2 = new AbortController();
    const b2 = gate.acquire(abortB2.signal, 4_000, "build");
    abortB2.abort();
    expect(await b2).toBe("aborted");

    timers.tick(2_000);
    expect(await b1).toBe("go");
    timers.tick(4_000);
    expect(await quote).toBe("go");
    expect(order).toEqual(["b1:go", "q:go"]);
    expect(timers.pending()).toBe(0);
  });
});

describe("createCircuitBreaker", () => {
  it("stays closed below threshold and resets consecutive failures on success", () => {
    const clock = fixedClock(1_000);
    const breaker = createCircuitBreaker({ clock });
    expect(DEFAULT_CIRCUIT_FAILURE_THRESHOLD).toBe(5);
    expect(DEFAULT_CIRCUIT_COOLDOWN_MS).toBe(15_000);

    for (let i = 0; i < 4; i++) {
      expect(breaker.allow()).toBe(true);
      breaker.recordFailure();
    }
    expect(breaker.state()).toBe("closed");
    expect(breaker.failures()).toBe(4);
    expect(breaker.openUntil()).toBeNull();

    breaker.recordSuccess();
    expect(breaker.failures()).toBe(0);
    expect(breaker.state()).toBe("closed");
  });

  it("opens after 5 consecutive failures, cools down 15 s, and recovers via a single half-open probe", () => {
    const clock = fixedClock(10_000);
    const breaker = createCircuitBreaker({ clock });
    for (let i = 0; i < 5; i++) breaker.recordFailure();

    expect(breaker.state()).toBe("open");
    expect(breaker.openUntil()).toBe(25_000);
    expect(breaker.allow()).toBe(false);

    clock.advance(14_999);
    expect(breaker.state()).toBe("open");
    expect(breaker.allow()).toBe(false);

    clock.advance(1);
    expect(breaker.state()).toBe("half_open");
    expect(breaker.openUntil()).toBeNull();
    // Only one half-open probe is allowed in flight at a time.
    expect(breaker.allow()).toBe(true);
    expect(breaker.allow()).toBe(false);

    // An aborted probe releases the half-open slot without closing or re-opening.
    breaker.releaseProbe();
    expect(breaker.state()).toBe("half_open");
    expect(breaker.allow()).toBe(true);

    // A successful probe closes the circuit and resets failures.
    breaker.recordSuccess();
    expect(breaker.state()).toBe("closed");
    expect(breaker.failures()).toBe(0);
    expect(breaker.allow()).toBe(true);
  });

  it("re-opens immediately for another cool-down if the half-open probe fails", () => {
    const clock = fixedClock(0);
    const breaker = createCircuitBreaker({ clock, failureThreshold: 2, cooldownMs: 5_000 });
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.state()).toBe("open");

    clock.advance(5_000);
    expect(breaker.state()).toBe("half_open");
    expect(breaker.allow()).toBe(true);
    breaker.recordFailure();
    expect(breaker.state()).toBe("open");
    expect(breaker.openUntil()).toBe(10_000);
    expect(breaker.allow()).toBe(false);
  });

  it("classifies 5xx and timeout/unavailable as circuit failures and rejects invalid config", () => {
    expect(isCircuitFailure(500)).toBe(true);
    expect(isCircuitFailure(503)).toBe(true);
    expect(isCircuitFailure(null, "timeout")).toBe(true);
    expect(isCircuitFailure(null, "unavailable")).toBe(true);
    expect(isCircuitFailure(200)).toBe(false);
    expect(isCircuitFailure(400)).toBe(false);
    expect(isCircuitFailure(429, "rate_limited")).toBe(false);

    const clock = fixedClock();
    expect(() => createCircuitBreaker({ clock, failureThreshold: 0 })).toThrow(RangeError);
    expect(() => createCircuitBreaker({ clock, cooldownMs: 0 })).toThrow(RangeError);
  });
});
