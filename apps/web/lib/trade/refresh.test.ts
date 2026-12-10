import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  createRefreshTimer,
  planRefresh,
  REFRESH,
  type RefreshPlan,
  type RefreshSnapshot,
  refreshDelayMs,
} from "./refresh";

const T = 1_000_000;
const t = (ms: number): UnixMs => unixMs(T + ms);

const BASE: RefreshSnapshot = {
  visible: true,
  hasRequest: true,
  ordering: false,
  loading: false,
  lastInputAt: t(0),
  lastAttemptAt: t(0),
  failures: 0,
  expiresAt: null,
};

describe("refreshDelayMs", () => {
  it.each([
    [0, 10_000],
    [1, 20_000],
    [2, 40_000],
    [3, 40_000],
    [50, 40_000],
  ])("%i failures → %i ms", (failures, ms) => {
    expect(refreshDelayMs(failures)).toBe(ms);
  });
});

describe("planRefresh", () => {
  it.each<[string, Partial<RefreshSnapshot>, number, RefreshPlan]>([
    ["cadence", {}, 1_000, { kind: "at", at: t(10_000) }],
    ["one failure", { failures: 1 }, 1_000, { kind: "at", at: t(20_000) }],
    ["two failures", { failures: 2 }, 1_000, { kind: "at", at: t(40_000) }],
    ["expiry first", { expiresAt: t(6_000) }, 1_000, { kind: "at", at: t(4_000) }],
    ["expiry, min gap", { expiresAt: t(3_000) }, 1_000, { kind: "at", at: t(2_000) }],
    ["expiry later", { expiresAt: t(30_000) }, 1_000, { kind: "at", at: t(10_000) }],
    ["first quote debounced", { lastAttemptAt: null }, 0, { kind: "at", at: t(400) }],
    ["no request", { hasRequest: false }, 0, { kind: "paused", reason: "no_request" }],
    ["hidden", { visible: false }, 0, { kind: "paused", reason: "hidden" }],
    ["ordering", { ordering: true }, 0, { kind: "paused", reason: "ordering" }],
    ["loading", { loading: true }, 0, { kind: "paused", reason: "loading" }],
    ["idle", {}, 60_000, { kind: "paused", reason: "idle" }],
    [
      "idle before due",
      { failures: 2, lastAttemptAt: t(30_000) },
      31_000,
      { kind: "paused", reason: "idle" },
    ],
    ["input after idle", { lastInputAt: t(70_000) }, 70_000, { kind: "at", at: t(10_000) }],
  ])("%s", (_, patch, now, plan) => {
    expect(planRefresh({ ...BASE, ...patch }, t(now))).toEqual(plan);
  });
});

describe("createRefreshTimer", () => {
  /** A screen whose quotes answer at once with `outcome`; returns when each quote ran. */
  function run(outcomes: ("ok" | "fail")[], bookTtlMs: number | null, untilMs: number) {
    const clock = fixedClock(T);
    const timers = fakeTimers(clock);
    const snap: RefreshSnapshot = { ...BASE, lastAttemptAt: null };
    const at: number[] = [];
    const timer = createRefreshTimer(
      { clock, timers },
      () => snap,
      () => {
        const now = clock.now();
        at.push(now - T);
        snap.lastAttemptAt = now;
        const outcome = outcomes[at.length - 1] ?? "ok";
        snap.failures = outcome === "ok" ? 0 : snap.failures + 1;
        if (outcome === "ok") snap.expiresAt = bookTtlMs === null ? null : unixMs(now + bookTtlMs);
        timer.poke();
      },
    );
    timer.poke();
    timers.tick(untilMs);
    return { at, timer, timers, snap };
  }

  it.each<[string, ("ok" | "fail")[], number | null, number[]]>([
    ["10 s cadence until a minute idle", [], null, [400, 10_400, 20_400, 30_400, 40_400, 50_400]],
    [
      "2 s before a 10 s book expires",
      [],
      10_000,
      [400, 8_400, 16_400, 24_400, 32_400, 40_400, 48_400, 56_400],
    ],
    [
      "back-off 20 s, then 40 s, which runs into the idle pause",
      ["fail", "fail"],
      null,
      [400, 20_400],
    ],
  ])("%s", (_, outcomes, ttl, expected) => {
    expect(run(outcomes, ttl, 120_000).at).toEqual(expected);
  });

  it("pauses while hidden and resumes on the next poke", () => {
    const { at, timer, timers, snap } = run([], null, 15_000);
    expect(at).toEqual([400, 10_400]);
    snap.visible = false;
    timer.poke();
    timers.tick(30_000);
    expect(at).toEqual([400, 10_400]);
    snap.visible = true;
    snap.lastInputAt = unixMs(T + 45_000);
    timer.poke();
    timers.tick(0);
    expect(at).toEqual([400, 10_400, 45_000]);
  });

  it("a success after failures returns to the 10 s cadence", () => {
    expect(run(["fail", "ok"], null, 60_000).at).toEqual([400, 20_400, 30_400, 40_400, 50_400]);
  });

  it("stop() leaves no timer", () => {
    const { timer, timers } = run([], null, 1_000);
    timer.stop();
    timer.poke();
    expect(timers.pending()).toBe(0);
  });

  it("keeps the documented constants", () => {
    expect(REFRESH).toMatchObject({ cadenceMs: 10_000, expiryMarginMs: 2_000, idleMs: 60_000 });
  });
});
