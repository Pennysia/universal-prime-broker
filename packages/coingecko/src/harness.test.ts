/**
 * Shared test harness: the real call chain (plan → budget → http) over fixtureFetch, fixedClock
 * and fakeTimers. Imported by other tests; its one self-test runs with each importer.
 */
import type { PlanId } from "@upb/core/model/report";
import type { Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createBudget } from "./budget";
import { type CgCallRequest, createCall } from "./call";
import { cgUrl, planProfile } from "./plan";
import type { PlanState } from "./types";

export const TEST_KEY = "test-key-not-real";
export const testSecret: Secret = {
  reveal: () => TEST_KEY,
  toString: () => "***",
  toJSON: () => "***",
};

/** "GET <url>" for a request on a plan, as fixtureFetch keys it. */
export function routeOf(plan: PlanId, request: CgCallRequest): string {
  return `GET ${cgUrl(planProfile(plan), request.host, request.path, request.query).href}`;
}

/** A real call chain (plan → budget → http) over fixtureFetch, fixedClock and fakeTimers. */
export function harness(
  plan: PlanId,
  routes: Record<string, FixtureResponse | FixtureHandler>,
  state?: PlanState,
) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const fake = fixtureFetch(routes);
  const profile = planProfile(plan);
  const budget = createBudget(profile.budget, { clock, timers });
  const planState: PlanState = state ?? { state: "resolved", profile, resolvedAt: clock.now() };
  const call = createCall({
    plan: () => planState,
    key: plan === "keyless" ? null : testSecret,
    budget,
    http: { fetch: fake.fetch, clock, timers, log },
  });
  return { call, clock, timers, log, budget, calls: fake.calls, profile };
}

describe("harness", () => {
  it("wires a resolved plan with the key only on keyed plans", () => {
    expect(harness("keyless", {}).profile.keyHeader).toBeNull();
    expect(harness("demo", {}).profile.keyHeader).toBe("x-cg-demo-api-key");
  });
});
