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
    providers: () => 3,
    memory: () => ({ rss: 48_000_000, heapUsed: 24_000_000 }),
  });
  const options = { clock, log: captureLog(), timers: fakeTimers(clock) };
  const app = routeHarness(routes, token === null ? options : { ...options, internalToken: token });
  return { app, clock };
}

const RESOLVED: PlanState = { state: "resolved", profile: KEYLESS, resolvedAt: unixMs(START) };
const bearer = (token: string, path = "/internal/status") =>
  new Request(`http://api.test${path}`, { headers: { authorization: `Bearer ${token}` } });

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

  it("flips to 503 unavailable (reason: draining) once draining becomes true, even with a resolved plan", async () => {
    let draining = false;
    const { app } = setup(RESOLVED, TOKEN, () => draining);
    expect((await app.fetch("/readyz")).status).toBe(200);
    draining = true;
    const response = await app.fetch("/readyz");
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: {
        code: "unavailable",
        message: "The service is not available right now.",
        detail: { reason: "draining" },
      },
    });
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

  it("shows plan, draining, memory, providers, upstream counters and caches with the token", async () => {
    let draining = false;
    const { app, clock } = setup(RESOLVED, TOKEN, () => draining);
    clock.advance(90_500);
    const response = await app.fetch(bearer(TOKEN));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      uptimeS: 90,
      draining: false,
      memory: { rss: 48_000_000, heapUsed: 24_000_000 },
      providers: 3,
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
    draining = true;
    const drainingRes = await app.fetch(bearer(TOKEN));
    expect(await drainingRes.json()).toMatchObject({ draining: true });
  });
});

describe("/internal/metrics", () => {
  it("is 503 without a configured token and 401 with wrong or missing token", async () => {
    expect((await setup(RESOLVED, null).app.fetch(bearer(TOKEN, "/internal/metrics"))).status).toBe(
      503,
    );
    const { app } = setup(RESOLVED);
    expect((await app.fetch(bearer("w".repeat(32), "/internal/metrics"))).status).toBe(401);
    expect((await app.fetch("/internal/metrics")).status).toBe(401);
  });

  it("serves Prometheus text format with security headers, counters, memory and readiness", async () => {
    let draining = false;
    const { app, clock } = setup(RESOLVED, TOKEN, () => draining);
    clock.advance(45_000);
    const response = await app.fetch(bearer(TOKEN, "/internal/metrics"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; version=0.0.4; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await response.text();
    expect(body).toContain("upb_ready 1\n");
    expect(body).toContain("upb_draining 0\n");
    expect(body).toContain("upb_process_uptime_seconds 45\n");
    expect(body).toContain("upb_process_memory_rss_bytes 48000000\n");
    expect(body).toContain("upb_process_memory_heap_used_bytes 24000000\n");
    expect(body).toContain("upb_providers_enabled 3\n");
    expect(body).toContain("upb_rpc_calls_total 7\n");
    expect(body).toContain('upb_coingecko_calls_total{host="coins"} 3\n');
    expect(body).toContain('upb_coingecko_budget_minute_remaining{host="coins"} 2\n');
    expect(body).toContain('upb_cache_hits_total{cache="prices"} 5\n');

    draining = true;
    const drained = await app.fetch(bearer(TOKEN, "/internal/metrics"));
    const drainedBody = await drained.text();
    expect(drainedBody).toContain("upb_ready 0\n");
    expect(drainedBody).toContain("upb_draining 1\n");
  });

  it("reports upb_ready 0 on plan error without leaking CoinGecko detail", async () => {
    const { app } = setup({
      state: "error",
      reason: "key_rejected",
      detail: "upstream said: bad key xyz",
    });
    const response = await app.fetch(bearer(TOKEN, "/internal/metrics"));
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("upb_ready 0\n");
    expect(body).not.toContain("bad key xyz");
  });
});
