import type { Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  createPlanResolver,
  type PlanSetting,
  probePlan,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
} from "./resolve";

const PRO = "GET https://pro-api.coingecko.com/api/v3/key";
const DEMO = "GET https://api.coingecko.com/api/v3/ping";
const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

function setup(routes: Record<string, FixtureResponse | (() => FixtureResponse)>) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const fake = fixtureFetch(routes);
  return { deps: { fetch: fake.fetch, clock, timers, log }, calls: fake.calls, timers, log };
}

const KEY = secret("test-key");
const planOf = (state: Awaited<ReturnType<typeof probePlan>>) =>
  state.state === "resolved" ? state.profile.id : state.state;

describe("probePlan", () => {
  it("no key: keyless without a probe", async () => {
    const { deps, calls } = setup({});
    const state = await probePlan({ key: null, plan: "auto" }, deps);
    expect(planOf(state)).toBe("keyless");
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["pro key, auto", "auto", { [PRO]: { json: { plan: "Analyst" } } }, "analyst", [PRO]],
    ["pro key, pro", "pro", { [PRO]: { json: {} } }, "analyst", [PRO]],
    [
      "demo key, auto",
      "auto",
      { [PRO]: { status: 400, json: { status: { error_code: 10011 } } }, [DEMO]: { json: {} } },
      "demo",
      [PRO, DEMO],
    ],
    [
      "demo key, demo",
      "demo",
      { [DEMO]: { json: { gecko_says: "(V3) To the Moon!" } } },
      "demo",
      [DEMO],
    ],
  ] as const)("%s", async (_name, plan, routes, expected, probes) => {
    const { deps, calls } = setup(routes as Record<string, FixtureResponse>);
    const state = await probePlan({ key: KEY, plan }, deps);
    expect(planOf(state)).toBe(expected);
    expect(calls.map((c) => c.key)).toEqual(probes);
  });

  it("sends the key only in the plan's header", async () => {
    const { deps, calls } = setup({ [PRO]: { json: {} } });
    await probePlan({ key: KEY, plan: "pro" }, deps);
    expect(calls[0]?.request.headers.get("x-cg-pro-api-key")).toBe("test-key");
    expect(calls[0]?.request.url).not.toContain("test-key");
  });

  it("a Demo key on the pro host is a wrong-host error naming the fix", async () => {
    const { deps } = setup({ [PRO]: { status: 400, json: { status: { error_code: 10011 } } } });
    const state = await probePlan({ key: KEY, plan: "pro" }, deps);
    expect(state).toMatchObject({ state: "error", reason: "wrong_host" });
    expect(state.state === "error" && state.detail).toMatch(/COINGECKO_PLAN=demo/);
  });

  it("a paid key on the demo host is a wrong-host error naming the fix", async () => {
    const { deps } = setup({ [DEMO]: { status: 400, json: { status: { error_code: 10010 } } } });
    const state = await probePlan({ key: KEY, plan: "demo" }, deps);
    expect(state).toMatchObject({ state: "error", reason: "wrong_host" });
    expect(state.state === "error" && state.detail).toMatch(/COINGECKO_PLAN=pro/);
  });

  it("a bad key is rejected on every host", async () => {
    const bad = { status: 401, json: { status: { error_code: 10002 } } };
    const { deps } = setup({ [PRO]: bad, [DEMO]: bad });
    expect(await probePlan({ key: KEY, plan: "auto" }, deps)).toMatchObject({
      state: "error",
      reason: "key_rejected",
    });
  });

  it("a timeout or outage leaves the plan unresolved", async () => {
    const { deps } = setup({ [PRO]: { status: 503 } });
    expect(await probePlan({ key: KEY, plan: "auto" }, deps)).toMatchObject({
      state: "unresolved",
    });
    const down = setup({});
    const failing = {
      ...down.deps,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    };
    expect(await probePlan({ key: KEY, plan: "demo" }, failing)).toMatchObject({
      state: "unresolved",
    });
  });
});

describe("createPlanResolver", () => {
  it("retries an unresolved plan in the background, then resolves", async () => {
    let up = false;
    const { deps, timers } = setup({ [DEMO]: () => (up ? { json: {} } : { status: 503 }) });
    const resolver = createPlanResolver({ key: KEY, plan: "demo" } satisfies PlanSetting, deps);
    await resolver.start();
    expect(resolver.state().state).toBe("unresolved");
    up = true;
    timers.tick(RETRY_FIRST_MS);
    await flushPromises();
    expect(planOf(resolver.state())).toBe("demo");
    resolver.stop();
    expect(timers.pending()).toBe(0);
  });

  it("stops the boot on a wrong host, naming the fix", async () => {
    const { deps } = setup({ [PRO]: { status: 400, json: { status: { error_code: 10011 } } } });
    const resolver = createPlanResolver({ key: KEY, plan: "pro" }, deps);
    await expect(resolver.start()).rejects.toThrow(/COINGECKO_PLAN=demo/);
  });

  it("stop() cancels a pending retry", async () => {
    const { deps, timers } = setup({ [DEMO]: { status: 503 } });
    const resolver = createPlanResolver({ key: KEY, plan: "demo" }, deps);
    await resolver.start();
    expect(timers.pending()).toBe(1);
    resolver.stop();
    expect(timers.pending()).toBe(0);
  });

  it("retries across repeated 5xx and network outages with capped backoff until recovery", async () => {
    let attempt = 0;
    const { deps, timers } = setup({});
    const transientDeps = {
      ...deps,
      fetch: async () => {
        attempt += 1;
        if (attempt <= 2) return new Response("", { status: 503 });
        if (attempt <= 5) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({ gecko_says: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    };
    const resolver = createPlanResolver({ key: KEY, plan: "demo" }, transientDeps);
    await resolver.start();
    const first = resolver.state();
    expect(first.state).toBe("unresolved");
    const since = first.state === "unresolved" ? first.since : -1;

    // Backoff schedule: 30s -> 60s -> 120s -> 240s -> 300s (RETRY_MAX_MS).
    for (const step of [
      RETRY_FIRST_MS,
      RETRY_FIRST_MS * 2,
      RETRY_FIRST_MS * 4,
      RETRY_FIRST_MS * 8,
    ]) {
      timers.tick(step);
      await flushPromises();
      const s = resolver.state();
      expect(s.state).toBe("unresolved");
      if (s.state === "unresolved") expect(s.since).toBe(since);
    }

    timers.tick(RETRY_MAX_MS);
    await flushPromises();
    expect(planOf(resolver.state())).toBe("demo");
    expect(attempt).toBe(6);
    expect(timers.pending()).toBe(0);
    resolver.stop();
  });
});

/** Lets the probe's promise chain run after a timer fired. */
async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}
