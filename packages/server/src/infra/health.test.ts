import type { PlanProfile, PlanState } from "@upb/coingecko/types";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, routeHarness } from "../http/testing";
import { healthRoutes } from "./health";

const TOKEN = "s".repeat(32);
const START = Date.UTC(2026, 11, 11, 0, 0, 0);

const KEYLESS: PlanProfile = {
  id: "keyless",
  baseUrls: {
    coins: "https://api.coingecko.com/api/v3",
    onchain: "https://api.geckoterminal.com/api/v2",
  },
  onchainPrefix: "",
  keyHeader: null,
  budget: { perMinute: 5, perDay: null },
  maxAddressesPerPriceCall: 1,
  reportMethods: [],
  secondCandles: false,
  report: { maxSwaps: 10, days: 2 },
  badge: "Keyless · minute candles",
};

function setup(plan: PlanState, token: string | null = TOKEN, isDraining = () => false) {
  const clock = fixedClock(START);
  const routes = healthRoutes({
    startedAt: unixMs(START),
    coingecko: {
      plan: () => plan,
      counters: () => [
        {
          host: "coins",
          calls: 3,
          rateLimited: 1,
          errors: 0,
          minuteRemaining: 2,
          dayRemaining: null,
        },
      ],
    },
    rpc: { counters: () => ({ calls: 7, rateLimited: 0, errors: 1 }) },
    caches: () => [
      { name: "prices", entries: 2, hits: 5, staleHits: 1, misses: 2, loads: 2, failures: 0 },
    ],
    draining: isDraining,
  });
  const options = { clock, log: captureLog(), timers: fakeTimers(clock) };
  const app = routeHarness(routes, token === null ? options : { ...options, internalToken: token });
  return { app, clock };
}

const RESOLVED: PlanState = { state: "resolved", profile: KEYLESS, resolvedAt: unixMs(START) };
const bearer = (token: string) =>
  new Request("http://api.test/internal/status", { headers: { authorization: `Bearer ${token}` } });

describe("/healthz", () => {
  it("answers 200 whatever the plan", async () => {
    const { app } = setup({ state: "unresolved", since: unixMs(START) });
    const response = await app.fetch("/healthz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("/readyz", () => {
  it("is ready once the plan is resolved", async () => {
    const { app } = setup(RESOLVED);
    const response = await app.fetch("/readyz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ready",
      plan: {
        state: "resolved",
        id: "keyless",
        badge: "Keyless · minute candles",
        resolvedAt: START,
      },
    });
  });

  it("is 503 unavailable while the plan is unresolved", async () => {
    const { app } = setup({ state: "unresolved", since: unixMs(START) });
    const response = await app.fetch("/readyz");
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe("unavailable");
  });

  it("is 503 plan_error when the key was rejected, without CoinGecko's text", async () => {
    const { app } = setup({
      state: "error",
      reason: "key_rejected",
      detail: "upstream said: bad key xyz",
    });
    const response = await app.fetch("/readyz");
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(text).toContain("plan_error");
    expect(text).toContain("key_rejected");
    expect(text).not.toContain("bad key xyz");
  });

  it("flips to 503 draining once draining becomes true, even with a resolved plan", async () => {
    let draining = false;
    const { app } = setup(RESOLVED, TOKEN, () => draining);
    expect((await app.fetch("/readyz")).status).toBe(200);
    draining = true;
    const response = await app.fetch("/readyz");
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ready: false, reason: "draining" });
  });
});

describe("/internal/status", () => {
  it("is 503 without a configured token", async () => {
    const { app } = setup(RESOLVED, null);
    const response = await app.fetch(bearer(TOKEN));
    expect(response.status).toBe(503);
  });

  it("is 401 with a wrong token or none", async () => {
    const { app } = setup(RESOLVED);
    expect((await app.fetch(bearer("w".repeat(32)))).status).toBe(401);
    expect((await app.fetch("/internal/status")).status).toBe(401);
  });

  it("shows plan, upstream counters and caches with the token", async () => {
    const { app, clock } = setup(RESOLVED);
    clock.advance(90_500);
    const response = await app.fetch(bearer(TOKEN));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      uptimeS: 90,
      plan: {
        state: "resolved",
        id: "keyless",
        badge: "Keyless · minute candles",
        resolvedAt: START,
      },
      upstreams: {
        rpc: { calls: 7, rateLimited: 0, errors: 1 },
        coingecko: [
          {
            host: "coins",
            calls: 3,
            rateLimited: 1,
            errors: 0,
            minuteRemaining: 2,
            dayRemaining: null,
          },
        ],
      },
      caches: [
        { name: "prices", entries: 2, hits: 5, staleHits: 1, misses: 2, loads: 2, failures: 0 },
      ],
    });
  });
});
