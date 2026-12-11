import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createBudget, DAY_MS, MINUTE_MS, PAUSE_MS, PROBE_TIMEOUT_MS } from "./budget";

const B = "https://api.coingecko.com";

function setup(perMinute: number, perDay: number | null = null) {
  const clock = fixedClock(Date.UTC(2026, 11, 10, 12, 0, 0));
  const timers = fakeTimers(clock);
  const budget = createBudget({ perMinute, perDay }, { clock, timers });
  return { clock, timers, budget };
}

describe("minute bucket and priority classes", () => {
  it("caps the report class at 75 % and leaves the rest to interactive calls", async () => {
    const { budget } = setup(80);
    for (let i = 0; i < 60; i += 1) expect(await budget.acquire(B, "report")).toEqual({ ok: true });
    const refused = await budget.acquire(B, "report");
    expect(refused).toMatchObject({ ok: false, reason: "budget" });
    for (let i = 0; i < 20; i += 1) {
      expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    }
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });
    expect(budget.remaining(B).minute).toBe(0);
  });

  it("refuses with retryAt when the wait is over 2 s", async () => {
    const { budget, clock } = setup(4);
    const start = clock.now();
    for (let i = 0; i < 3; i += 1) await budget.acquire(B, "report");
    expect(await budget.acquire(B, "report")).toEqual({
      ok: false,
      reason: "budget",
      retryAt: start + MINUTE_MS,
    });
  });

  it("waits up to 2 s on injected timers, then runs", async () => {
    const { budget, clock, timers } = setup(4);
    for (let i = 0; i < 3; i += 1) await budget.acquire(B, "report");
    clock.advance(MINUTE_MS - 1_500);
    const pending = budget.acquire(B, "report");
    let result: unknown = null;
    void pending.then((r) => {
      result = r;
    });
    await Promise.resolve();
    expect(result).toBeNull();
    timers.tick(1_500);
    expect(await pending).toEqual({ ok: true });
  });

  it("keeps buckets apart", async () => {
    const { budget } = setup(1);
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    expect(await budget.acquire("https://api.geckoterminal.com", "interactive")).toEqual({
      ok: true,
    });
  });
});

describe("day counter", () => {
  it("stops at the day cap until the next UTC day", async () => {
    const { budget, clock } = setup(100, 2);
    await budget.acquire(B, "interactive");
    await budget.acquire(B, "interactive");
    const nextDay = (Math.floor(clock.now() / DAY_MS) + 1) * DAY_MS;
    expect(await budget.acquire(B, "interactive")).toEqual({
      ok: false,
      reason: "budget",
      retryAt: nextDay,
    });
    expect(budget.remaining(B).day).toBe(0);
    clock.set(nextDay);
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    expect(budget.remaining(B).day).toBe(1);
  });

  it("caps the report class at 75 % of perDay and reserves 25 % for interactive", async () => {
    const { budget, clock } = setup(100, 20);
    const nextDay = (Math.floor(clock.now() / DAY_MS) + 1) * DAY_MS;
    for (let i = 0; i < 15; i += 1) expect(await budget.acquire(B, "report")).toEqual({ ok: true });
    expect(await budget.acquire(B, "report")).toEqual({
      ok: false,
      reason: "budget",
      retryAt: nextDay,
    });
    expect(budget.remaining(B).day).toBe(5);
    for (let i = 0; i < 5; i += 1) {
      expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    }
    expect(await budget.acquire(B, "interactive")).toEqual({
      ok: false,
      reason: "budget",
      retryAt: nextDay,
    });
    expect(budget.remaining(B).day).toBe(0);
    clock.set(nextDay);
    expect(await budget.acquire(B, "report")).toEqual({ ok: true });
  });
});

describe("pause and resume", () => {
  it("pauses the bucket 60 s after three failures in a row, then resumes", async () => {
    const { budget, clock } = setup(100);
    for (let i = 0; i < 3; i += 1) {
      await budget.acquire(B, "interactive");
      budget.record(B, { kind: "failed" });
    }
    const pausedAt = clock.now();
    expect(budget.remaining(B).pausedUntil).toBe(pausedAt + PAUSE_MS);
    expect(await budget.acquire(B, "interactive")).toEqual({
      ok: false,
      reason: "budget",
      retryAt: pausedAt + PAUSE_MS,
    });
    clock.advance(PAUSE_MS);
    expect(budget.remaining(B).pausedUntil).toBeNull();
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: true });
  });

  it("a success or an answered error resets the streak", async () => {
    const { budget } = setup(100);
    budget.record(B, { kind: "failed" });
    budget.record(B, { kind: "failed" });
    budget.record(B, { kind: "answered" });
    budget.record(B, { kind: "failed" });
    budget.record(B, { kind: "failed" });
    budget.record(B, { kind: "ok" });
    budget.record(B, { kind: "failed" });
    expect(budget.remaining(B).pausedUntil).toBeNull();
  });

  it("honours Retry-After, and pauses a full minute when it is absent or 0", async () => {
    const { budget, clock } = setup(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 5_000 });
    expect(budget.remaining(B).pausedUntil).toBe(clock.now() + 5_000);
    clock.advance(5_000);
    budget.record(B, { kind: "rate_limited", retryAfterMs: null });
    expect(budget.remaining(B).pausedUntil).toBe(clock.now() + PAUSE_MS);
  });

  it("allows only one half-open probe after pause expires, then resumes on ok", async () => {
    const { budget, clock } = setup(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 5_000 });
    clock.advance(5_000);
    const probeAt = clock.now();
    const [first, second, third] = await Promise.all([
      budget.acquire(B, "interactive"),
      budget.acquire(B, "interactive"),
      budget.acquire(B, "report"),
    ]);
    expect(first).toMatchObject({ ok: true });
    const probeId = first.ok ? first.probeId : undefined;
    expect(probeId).toBeDefined();
    expect(second).toEqual({ ok: false, reason: "budget", retryAt: probeAt + PROBE_TIMEOUT_MS });
    expect(third).toEqual({ ok: false, reason: "budget", retryAt: probeAt + PROBE_TIMEOUT_MS });

    budget.record(B, { kind: "ok" }, probeId);
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
  });

  it("re-pauses immediately if the half-open probe fails or hits 429", async () => {
    const { budget, clock } = setup(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 5_000 });
    clock.advance(5_000);
    const p1 = await budget.acquire(B, "interactive");
    expect(p1).toMatchObject({ ok: true });
    budget.record(B, { kind: "failed" }, p1.ok ? p1.probeId : undefined);
    expect(budget.remaining(B).pausedUntil).toBe(clock.now() + PAUSE_MS);

    clock.advance(PAUSE_MS);
    const p2 = await budget.acquire(B, "interactive");
    expect(p2).toMatchObject({ ok: true });
    budget.record(B, { kind: "rate_limited", retryAfterMs: 7_000 }, p2.ok ? p2.probeId : undefined);
    expect(budget.remaining(B).pausedUntil).toBe(clock.now() + 7_000);
  });

  it("releases a leaked half-open probe after PROBE_TIMEOUT_MS", async () => {
    const { budget, clock } = setup(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 5_000 });
    clock.advance(5_000);
    const first = await budget.acquire(B, "interactive");
    expect(first).toMatchObject({ ok: true });
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });
    clock.advance(PROBE_TIMEOUT_MS);
    const second = await budget.acquire(B, "interactive");
    expect(second).toMatchObject({ ok: true });
    expect(second.ok ? second.probeId : undefined).not.toBe(first.ok ? first.probeId : undefined);
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });
    // Stale first probe completing must not clear the replacement probe.
    budget.record(B, { kind: "ok" }, first.ok ? first.probeId : undefined);
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });
    budget.record(B, { kind: "ok" }, second.ok ? second.probeId : undefined);
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
  });

  it("ignores pre-pause in-flight outcomes while a half-open probe is active", async () => {
    const { budget, clock } = setup(100);
    // Call A and Call B are acquired before any pause (no probeId).
    const callA = await budget.acquire(B, "interactive");
    const callB = await budget.acquire(B, "interactive");
    expect(callA).toEqual({ ok: true });
    expect(callB).toEqual({ ok: true });

    clock.advance(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 1_000 });
    clock.advance(1_000);
    // Call C acquires the single half-open probe.
    const probeC = await budget.acquire(B, "interactive");
    expect(probeC).toMatchObject({ ok: true });
    const probeId = probeC.ok ? probeC.probeId : undefined;
    expect(probeId).toBeDefined();

    // Pre-pause Call B returns ok or failed: must neither clear the probe nor re-pause.
    clock.advance(100);
    budget.record(B, { kind: "ok" });
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });
    budget.record(B, { kind: "failed" });
    expect(budget.remaining(B).pausedUntil).toBeNull();
    expect(await budget.acquire(B, "interactive")).toMatchObject({ ok: false, reason: "budget" });

    // Only probe C's own ok clears the half-open gate.
    budget.record(B, { kind: "ok" }, probeId);
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
  });

  it("clears pausedUntil when the probe settles ok at or after PROBE_TIMEOUT_MS", async () => {
    const { budget, clock } = setup(100);
    budget.record(B, { kind: "rate_limited", retryAfterMs: 2_000 });
    clock.advance(2_000);
    const probe = await budget.acquire(B, "interactive");
    expect(probe).toMatchObject({ ok: true });
    const probeId = probe.ok ? probe.probeId : undefined;

    // Probe finishes right at PROBE_TIMEOUT_MS before any second probe starts.
    clock.advance(PROBE_TIMEOUT_MS);
    budget.record(B, { kind: "ok" }, probeId);
    // Next calls run immediately as normal traffic (no extra probe).
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
    expect(await budget.acquire(B, "interactive")).toEqual({ ok: true });
  });
});
