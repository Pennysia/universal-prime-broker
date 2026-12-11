import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  CLIENT_REPORTS_PER_HOUR,
  createAdmission,
  JOB_CONCURRENCY,
  REPORTS_PER_HOUR,
} from "./admission";

const HOUR_MS = 3_600_000;

describe("createAdmission", () => {
  it("caps Analyst at 60 new reports per rolling hour", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    expect(REPORTS_PER_HOUR.analyst).toBe(60);
    for (let i = 0; i < 60; i += 1) {
      expect(admission.admit("analyst", 0)).toEqual({ ok: true });
      clock.advance(1_000);
    }
    expect(admission.admit("analyst", 0)).toEqual({
      ok: false,
      scope: "hourly",
      retryAfterS: 3_600 - 60,
    });
    clock.advance(HOUR_MS - 60_000 - 1);
    expect(admission.admit("analyst", 0)).toEqual({
      ok: false,
      scope: "hourly",
      retryAfterS: 1,
    });
    clock.advance(1);
    expect(admission.admit("analyst", 0)).toEqual({ ok: true });
  });

  it("enforces a per-client hourly limit without blocking other clients", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.keyless; i += 1) {
      expect(admission.admit("keyless", 0, "client-a")).toEqual({ ok: true });
      clock.advance(10_000);
    }
    expect(admission.admit("keyless", 0, "client-a")).toEqual({
      ok: false,
      scope: "client_hourly",
      retryAfterS: 3_600 - CLIENT_REPORTS_PER_HOUR.keyless * 10,
    });
    // Another client can still use the remaining global hourly quota.
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.keyless; i += 1) {
      expect(admission.admit("keyless", 0, "client-b")).toEqual({ ok: true });
    }
    // Global 10/h cap is now reached for a third client too.
    expect(admission.admit("keyless", 0, "client-c")).toMatchObject({
      ok: false,
      scope: "hourly",
    });
    // Once client-a's oldest entry ages out, client-a is admitted again.
    clock.advance(HOUR_MS - CLIENT_REPORTS_PER_HOUR.keyless * 10_000);
    expect(admission.admit("keyless", 0, "client-a")).toEqual({ ok: true });
  });

  it("enforces per-client hourly cap on Analyst and never charges refused attempts", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    expect(admission.admit("analyst", JOB_CONCURRENCY.analyst, "client-a")).toEqual({
      ok: false,
      scope: "concurrency",
      retryAfterS: 30,
    });
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.analyst; i += 1) {
      expect(admission.admit("analyst", 0, "client-a")).toEqual({ ok: true });
    }
    expect(admission.admit("analyst", 0, "client-a")).toMatchObject({
      ok: false,
      scope: "client_hourly",
    });
    expect(admission.admit("analyst", 0, "client-b")).toEqual({ ok: true });
  });
});
