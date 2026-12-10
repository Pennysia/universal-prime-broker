import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { isOnCurve } from "@upb/core/contract/on-curve";
import { unixMs } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import type { PlanId } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  limitsFor,
  parseReportWallet,
  REPORT_LIMITS,
  reportWindow,
  resolvedProfile,
} from "./request";

describe("report limits per plan", () => {
  it.each([
    ["keyless", 10, 2, 200],
    ["demo", 50, 7, 200],
    ["analyst", 200, 30, 1000],
  ] as const)("%s: %i swaps over %i days, %i signatures scanned", (plan, swaps, days, scan) => {
    expect(REPORT_LIMITS[plan]).toEqual({ maxSwaps: swaps, days, scanCap: scan });
    expect(limitsFor(PLAN_PROFILES[plan])).toEqual({ maxSwaps: swaps, days, scanCap: scan });
  });

  it("takes the smaller limit when the profile and the table disagree", () => {
    const drifted = { id: "demo" as PlanId, report: { maxSwaps: 500, days: 3 } };
    expect(limitsFor(drifted)).toEqual({ maxSwaps: 50, days: 3, scanCap: 200 });
  });

  it.each([
    ["keyless", 2],
    ["demo", 7],
    ["analyst", 30],
  ] as const)("%s window ends now and reaches back %i days", (plan, days) => {
    const now = fixedClock().now();
    const window = reportWindow(now, REPORT_LIMITS[plan]);
    expect(window).toEqual({ from: now - days * DAY_MS, to: now });
  });

  it("never starts the window before the epoch", () => {
    expect(reportWindow(unixMs(1_000), { days: 2 })).toEqual({ from: 0, to: 1_000 });
  });
});

describe("parseReportWallet", () => {
  it.each([
    // On the curve (a normal wallet).
    ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", true],
    // Off the curve (a program-derived address): a report may still read it.
    ["5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", true],
    ["So11111111111111111111111111111111111111112", true],
    ["", false],
    ["not-base58-0OIl", false],
    ["111111111111111111111111111111111", false],
    [" 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", false],
    ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWMx", false],
    [42, false],
    [null, false],
  ])("%j → %s", (input, ok) => {
    expect(parseReportWallet(input) !== null).toBe(ok);
  });

  it("the off-curve example really is off the curve", () => {
    const bytes = base58Decode("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
    expect(bytes !== null && isOnCurve(bytes)).toBe(false);
  });
});

describe("resolvedProfile", () => {
  it("returns the profile once the plan is resolved", () => {
    const profile = PLAN_PROFILES.keyless;
    const at = fixedClock().now();
    expect(resolvedProfile({ state: "resolved", profile, resolvedAt: at })).toBe(profile);
  });

  it.each([
    [{ state: "unresolved", since: unixMs(0) }, "unavailable"],
    [{ state: "error", reason: "key_rejected", detail: "x" }, "plan_error"],
    [{ state: "error", reason: "wrong_host", detail: "x" }, "plan_error"],
  ] as const)("%j fails closed with %s", (state, code) => {
    let thrown: unknown;
    try {
      resolvedProfile(state);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApiError);
    expect((thrown as ApiError).code).toBe(code);
  });
});
