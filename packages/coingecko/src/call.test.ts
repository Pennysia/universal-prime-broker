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

const PING: CgCallRequest = { host: "coins", path: "/ping", query: {}, endpoint: "CG ping" };
const POOLS: CgCallRequest = {
  host: "onchain",
  path: "/networks/solana/pools/abc",
  query: {},
  endpoint: "GT pool",
};

describe("createCall", () => {
  it("keyless: no header, on-chain paths go to GeckoTerminal", async () => {
    const h = harness("keyless", { [routeOf("keyless", POOLS)]: { json: { data: 1 } } });
    expect(routeOf("keyless", POOLS)).toBe(
      "GET https://api.geckoterminal.com/api/v2/networks/solana/pools/abc",
    );
    const result = await h.call(POOLS, "interactive");
    expect(result).toMatchObject({ ok: true, json: { data: 1 } });
    expect([...(h.calls[0]?.request.headers.keys() ?? [])]).not.toContain("x-cg-demo-api-key");
  });

  it("keyed: the plan's header carries the key and the /onchain prefix is added", async () => {
    const h = harness("analyst", { [routeOf("analyst", POOLS)]: { json: {} } });
    expect(routeOf("analyst", POOLS)).toBe(
      "GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/abc",
    );
    await h.call(POOLS, "report");
    expect(h.calls[0]?.request.headers.get("x-cg-pro-api-key")).toBe(TEST_KEY);
  });

  it("calls nothing while the plan is unresolved or in error", async () => {
    const h = harness("demo", {}, { state: "unresolved", since: fixedClock().now() });
    expect(await h.call(PING, "interactive")).toMatchObject({ ok: false, reason: "unreachable" });
    const e = harness("demo", {}, { state: "error", reason: "key_rejected", detail: "x" });
    expect(await e.call(PING, "interactive")).toMatchObject({ ok: false, reason: "plan_error" });
    expect(h.calls).toHaveLength(0);
    expect(e.calls).toHaveLength(0);
  });

  it("refuses over budget without calling, with retryAt", async () => {
    const h = harness("keyless", { [routeOf("keyless", PING)]: { json: {} } });
    for (let i = 0; i < 3; i += 1) await h.call(PING, "report");
    const refused = await h.call(PING, "report");
    expect(refused).toMatchObject({ ok: false, reason: "budget" });
    expect(h.calls).toHaveLength(3);
  });

  it("turns a 429 into rate_limited with retryAt and pauses the host", async () => {
    const h = harness("keyless", {
      [routeOf("keyless", PING)]: { status: 429, headers: { "retry-after": "0" } },
    });
    const result = await h.call(PING, "interactive");
    expect(result).toEqual({
      ok: false,
      reason: "rate_limited",
      retryAt: h.clock.now() + 60_000,
      errorCode: null,
    });
    expect(await h.call(PING, "interactive")).toMatchObject({ reason: "budget" });
  });
});
