import { secret } from "@upb/config/secret";
import { ApiError } from "@upb/core/model/errors";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createGlobalLimiter } from "../infra/global-limit";
import { crashFields } from "../infra/log";
import { createRateLimiter } from "../infra/rate-limit";
import { errorOf, HSTS_HEADER } from "./respond";
import { createRouter, MAX_OVERRUN_MS, PRE_PARSE_LIMIT, type RouterOptions } from "./router";
import type { AnyRoute, Schema } from "./types";

const TOKEN = "k".repeat(40);
const PEER = "203.0.113.9";

/** Accepts `{ n: <integer string> }`. */
const body: Schema<{ n: string }> = {
  parse: (input) =>
    typeof input === "object" &&
    input !== null &&
    typeof (input as { n?: unknown }).n === "string" &&
    /^\d+$/.test((input as { n: string }).n)
      ? { ok: true, value: { n: (input as { n: string }).n } }
      : { ok: false, issues: ["n: expected an integer string"] },
};

const query: Schema<{ q: string }> = {
  parse: (input) => {
    const q = (input as Record<string, string>)["q"];
    return q === undefined ? { ok: false, issues: ["q required"] } : { ok: true, value: { q } };
  },
};

const echo = (overrides: Partial<AnyRoute>): AnyRoute => ({
  method: "POST",
  path: "/internal/echo",
  access: "internal",
  limit: { perClient: { perMinute: 1, burst: 1 } },
  body: { schema: body, maxBytes: 64 },
  cache: "no-store",
  deadlineMs: 1000,
  handler: async (ctx) => ({ echoed: ctx.body, client: ctx.client }),
  ...overrides,
});

const get = (path: AnyRoute["path"], overrides: Partial<AnyRoute> = {}): AnyRoute =>
  echo({
    method: "GET",
    path,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 10 } },
    body: undefined as never,
    handler: async () => ({ ok: true }),
    ...overrides,
  });

function setup(routes: AnyRoute[], extra: Partial<RouterOptions> = {}) {
  const clock = fixedClock(1_000_000);
  const log = captureLog();
  let n = 0;
  const router = createRouter({
    routes,
    clock,
    log,
    timers: fakeTimers(clock),
    random: (size) => new Uint8Array(size).fill(++n),
    internalToken: secret(TOKEN),
    trustedProxyHops: 0,
    ...extra,
  });
  const send = (request: Request, peer = PEER) => router.fetch(request, { peer });
  return { router, clock, log, send };
}

function post(path: string, payload: string, headers: Record<string, string> = {}): Request {
  return new Request(`http://api.test${path}`, {
    method: "POST",
    body: payload,
    headers: { "content-type": "application/json", ...headers },
  });
}

const code = async (response: Response) =>
  ((await response.json()) as { error?: { code: string } }).error?.code;

const AUTH = { authorization: `Bearer ${TOKEN}` };

describe("router order", () => {
  // Each row fails every check from its own step onward; the earliest step must answer.
  it.each([
    ["path cap", `/internal/${"x".repeat(300)}`, { "sec-fetch-site": "cross-site" }, "{", 400],
    ["no route", "/internal/nope", { "sec-fetch-site": "cross-site" }, "{", 404],
    ["CSRF before auth", "/internal/echo", { "sec-fetch-site": "cross-site" }, "{", 403],
    ["auth before parse", "/internal/echo", {}, "{", 401],
    ["parse before limit", "/internal/echo", AUTH, '{"n":"x"}', 400],
    ["limit before handler", "/internal/echo", AUTH, '{"n":"7"}', 429],
  ])("%s", async (_name, path, headers, payload, status) => {
    const { send } = setup([echo({})]);
    // Exhaust the client's bucket first, so a step after parse would answer 429.
    await send(post("/internal/echo", '{"n":"1"}', AUTH));
    const response = await send(post(path, payload, headers));
    expect(response.status).toBe(status);
  });

  it("serves the handler with a fresh bucket, and a bad body takes no token", async () => {
    const { send } = setup([echo({})]);
    expect((await send(post("/internal/echo", '{"n":"x"}', AUTH))).status).toBe(400);
    const ok = await send(post("/internal/echo", '{"n":"7"}', AUTH));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ echoed: { n: "7" }, client: "ip4:203.0.113.9" });
    expect(ok.headers.get("ratelimit-remaining")).toBe("0");
    const limited = await send(post("/internal/echo", '{"n":"7"}', AUTH));
    expect(limited.status).toBe(429);
    expect(await code(limited)).toBe("rate_limited");
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(limited.headers.get("ratelimit-limit")).toBe("1");
  });

  it("answers 405 with Allow before CSRF", async () => {
    const { send } = setup([echo({ method: "GET", body: undefined as never })]);
    const response = await send(post("/internal/echo", "{", { "sec-fetch-site": "cross-site" }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
  });

  it("refuses a POST that is not JSON (form CSRF) before auth", async () => {
    const { send } = setup([echo({})]);
    const response = await send(post("/internal/echo", "n=1", { "content-type": "text/plain" }));
    expect(response.status).toBe(400);
  });

  it("answers 503 on internal routes when no token is configured", async () => {
    const { send } = setup([echo({})], { internalToken: null });
    expect((await send(post("/internal/echo", '{"n":"1"}', AUTH))).status).toBe(503);
  });

  it("applies the global limit after the per-client one", async () => {
    const route = echo({
      access: "public",
      path: "/api/v1/echo",
      limit: { perClient: { perMinute: 60, burst: 10 }, global: { perMinute: 1 } },
    });
    const { send } = setup([route]);
    expect((await send(post("/api/v1/echo", '{"n":"1"}'), "198.51.100.1")).status).toBe(200);
    const second = await send(post("/api/v1/echo", '{"n":"1"}'), "198.51.100.2");
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("60");
  });

  it("parses the query and refuses repeated keys", async () => {
    const route: AnyRoute = {
      method: "GET",
      path: "/api/v1/q",
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 10 } },
      query,
      cache: { maxAgeS: 5, swrS: 10 },
      deadlineMs: 1000,
      handler: async (ctx) => ({ query: ctx.query }),
    };
    const { send } = setup([route]);
    const ok = await send(new Request("http://api.test/api/v1/q?q=a"));
    expect(await ok.json()).toEqual({ query: { q: "a" } });
    expect(ok.headers.get("cache-control")).toBe("public, max-age=5, stale-while-revalidate=10");
    expect((await send(new Request("http://api.test/api/v1/q?q=a&q=b"))).status).toBe(400);
    expect((await send(new Request("http://api.test/api/v1/q"))).status).toBe(400);
  });
});

describe("route limits", () => {
  it("refuses limit null on any route but health", () => {
    for (const path of ["/healthz", "/readyz"] as const) {
      expect(() =>
        setup([echo({ method: "GET", path, access: "public", limit: null })]),
      ).not.toThrow();
    }
    expect(() => setup([echo({ path: "/api/v1/reports", access: "public", limit: null })])).toThrow(
      "limit null is only for health",
    );
    expect(() => setup([echo({ limit: null })])).toThrow("POST /internal/echo");
  });
});

describe("concurrency", () => {
  it("keeps a slot until a handler that ignores its signal finishes", async () => {
    let finish: () => void = () => undefined;
    const slow = echo({
      method: "GET",
      path: "/api/v1/slow",
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 10 }, global: { concurrency: 1 } },
      body: undefined as never,
      deadlineMs: 1000,
      handler: () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true });
        }),
    });
    const global = createGlobalLimiter({ clock: fixedClock(0) });
    const timers = fakeTimers(fixedClock(0));
    const { send, log } = setup([slow], { global, timers });
    const first = send(new Request("http://api.test/api/v1/slow"));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    timers.tick(1000);
    expect((await first).status).toBe(504);
    expect(global.inUse("GET /api/v1/slow")).toBe(1);
    const second = await send(new Request("http://api.test/api/v1/slow"), "198.51.100.3");
    expect(second.status).toBe(429);
    finish();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(global.inUse("GET /api/v1/slow")).toBe(0);
    expect(log.entries.some((entry) => entry.event === "http.overrun")).toBe(false);
  });

  it("frees the slot after MAX_OVERRUN_MS and logs http.overrun", async () => {
    const stuck = echo({
      method: "GET",
      path: "/api/v1/stuck",
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 10 }, global: { concurrency: 1 } },
      body: undefined as never,
      deadlineMs: 1000,
      handler: () => new Promise(() => undefined),
    });
    const global = createGlobalLimiter({ clock: fixedClock(0) });
    const timers = fakeTimers(fixedClock(0));
    const { send, log } = setup([stuck], { global, timers });
    const first = send(new Request("http://api.test/api/v1/stuck"));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    timers.tick(1000);
    const timedOut = await first;
    expect(timedOut.status).toBe(504);
    timers.tick(MAX_OVERRUN_MS);
    expect(global.inUse("GET /api/v1/stuck")).toBe(0);
    expect(log.entries.filter((entry) => entry.event === "http.overrun")).toEqual([
      expect.objectContaining({
        fields: { route: "/api/v1/stuck", requestId: timedOut.headers.get("x-request-id") },
      }),
    ]);
  });
});

describe("handler results", () => {
  const route = (handler: AnyRoute["handler"]): AnyRoute =>
    echo({
      method: "GET",
      path: "/healthz",
      access: "public",
      limit: null,
      body: undefined as never,
      handler,
    });

  it("completes a handler's own Response with security headers", async () => {
    const { send } = setup([route(async () => new Response("ok", { status: 202 }))]);
    const response = await send(new Request("http://api.test/healthz"));
    expect(response.status).toBe(202);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("maps a thrown ApiError or returned errorOf() and logs errorCode", async () => {
    const { send, log } = setup([
      route(async (ctx) => {
        if (ctx.req.url.endsWith("?ret")) return errorOf("not_found");
        throw new ApiError("no_offers", "jupiter: no route 0xdeadbeef");
      }),
    ]);
    const thrown = await send(new Request("http://api.test/healthz"));
    expect(thrown.status).toBe(422);
    expect(await thrown.text()).not.toContain("deadbeef");
    expect((await send(new Request("http://api.test/healthz?ret"))).status).toBe(404);
    const reqs = log.entries.filter((e) => e.event === "http.request");
    expect(reqs.map((e) => e.fields["errorCode"])).toEqual(["no_offers", "not_found"]);
  });

  it("turns a crash into 500 internal and logs class, code and requestId", async () => {
    const { send, log } = setup([
      route(async () => {
        const failure = new TypeError("secret detail https://rpc.example/?key=abc");
        Object.assign(failure, { code: "ERR_X" });
        throw failure;
      }),
    ]);
    const response = await send(new Request("http://api.test/healthz"));
    expect(response.status).toBe(500);
    expect(await code(response)).toBe("internal");
    const crash = log.entries.find((entry) => entry.event === "http.crash");
    expect(crash?.fields).toEqual({
      route: "/healthz",
      requestId: response.headers.get("x-request-id"),
      errorClass: "TypeError",
      errorCode: "ERR_X",
    });
    expect(log.entries.find((e) => e.event === "http.request")?.fields["errorCode"]).toBe(
      "internal",
    );
    expect(JSON.stringify(log.entries)).not.toContain("secret detail");
  });

  it("logs one access line with the route template, never the query or the IP", async () => {
    const { send, log, clock } = setup([
      echo({
        method: "GET",
        path: "/api/v1/orders/:id",
        access: "public",
        limit: { perClient: { perMinute: 60, burst: 10 } },
        body: undefined as never,
        handler: async () => {
          clock.advance(42);
          return { ok: true };
        },
      }),
    ]);
    await send(new Request("http://api.test/api/v1/orders/abc123?wallet=SECRETWALLET"));
    await send(new Request("http://api.test/nowhere?x=1"));
    const lines = log.entries.filter((entry) => entry.event === "http.request");
    expect(lines.map((entry) => entry.fields)).toEqual([
      {
        route: "/api/v1/orders/:id",
        method: "GET",
        status: 200,
        ms: 42,
        requestId: expect.any(String),
      },
      {
        route: "unmatched",
        method: "GET",
        status: 404,
        ms: 0,
        requestId: expect.any(String),
        errorCode: "not_found",
      },
    ]);
    const all = JSON.stringify(log.entries);
    for (const leak of ["SECRETWALLET", "abc123", PEER, "x=1"]) expect(all).not.toContain(leak);
  });
});

describe("crashFields", () => {
  it("drops codes that could carry text", () => {
    const failure = Object.assign(new Error("m"), { code: "has spaces and a secret" });
    expect(crashFields(failure)).toEqual({ errorClass: "Error", errorCode: null });
    expect(crashFields("thrown string")).toEqual({ errorClass: "string", errorCode: null });
    expect(crashFields(Object.assign(new Error("m"), { code: -32005 }))).toEqual({
      errorClass: "Error",
      errorCode: -32005,
    });
  });
});

describe("hardening", () => {
  it("throttles 404/400/401 floods before auth or parsing, while exempting health routes", async () => {
    let parsed = 0;
    const countingBody: Schema<{ n: string }> = {
      parse: (input) => {
        parsed++;
        return body.parse(input);
      },
    };
    const health = get("/healthz", { limit: null });
    const ready = get("/readyz", { limit: null });
    const { send } = setup([echo({ body: { schema: countingBody, maxBytes: 64 } }), health, ready]);

    // Spend the default pre-parse burst across 404, 401, and 400 requests.
    for (let i = 0; i < PRE_PARSE_LIMIT.burst; i++) {
      const mod = i % 3;
      const req =
        mod === 0
          ? new Request("http://api.test/missing")
          : mod === 1
            ? post("/internal/echo", '{"n":"x"}')
            : post("/internal/echo", '{"n":"x"}', AUTH);
      const res = await send(req);
      expect(res.status).toBe(mod === 0 ? 404 : mod === 1 ? 401 : 400);
    }
    const parsedBefore = parsed;

    // Next flood request is stopped with 429 + Retry-After before auth or body parsing.
    const blocked404 = await send(new Request("http://api.test/missing"));
    expect(blocked404.status).toBe(429);
    expect(Number(blocked404.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const blockedAuth = await send(post("/internal/echo", '{"n":"1"}'));
    expect(blockedAuth.status).toBe(429);
    const blockedParse = await send(post("/internal/echo", '{"n":"x"}', AUTH));
    expect(blockedParse.status).toBe(429);
    expect(parsed).toBe(parsedBefore);

    // Health checks remain exempt even for the throttled peer, and other peers are unaffected.
    expect((await send(new Request("http://api.test/healthz"))).status).toBe(200);
    expect((await send(new Request("http://api.test/readyz"))).status).toBe(200);
    expect((await send(new Request("http://api.test/missing"), "198.51.100.77")).status).toBe(404);
  });

  it("omits per-client RateLimit-* headers on Cache-Control: public responses", async () => {
    const pub = get("/api/v1/meta", {
      limit: { perClient: { perMinute: 60, burst: 1 } },
      cache: { maxAgeS: 10, swrS: 50 },
    });
    const { send } = setup([pub]);
    const ok = await send(new Request("http://api.test/api/v1/meta"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("public");
    expect(ok.headers.get("ratelimit-limit")).toBeNull();
    expect(ok.headers.get("ratelimit-remaining")).toBeNull();
    expect(ok.headers.get("ratelimit-reset")).toBeNull();

    // A 429 on that same route is no-store and still emits Retry-After and RateLimit-*.
    const limited = await send(new Request("http://api.test/api/v1/meta"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("cache-control")).toBe("no-store");
    expect(limited.headers.get("retry-after")).toBe("1");
    expect(limited.headers.get("ratelimit-limit")).toBe("1");
  });

  it("trusts X-Forwarded-For from configured proxy CIDRs only", async () => {
    const pub = get("/api/v1/whoami", { handler: async (ctx) => ({ client: ctx.client }) });
    let cidrReads = 0;
    const cidrs = new Proxy(["10.0.0.0/8", "fd00::/8"], {
      get: (target, prop, recv) => {
        if (prop === "0" || prop === "1") cidrReads++;
        return Reflect.get(target, prop, recv);
      },
    });
    const { send } = setup([pub], { trustedProxyHops: 1, trustedProxyCidrs: cidrs });
    expect(cidrReads).toBe(2);
    const req = () =>
      new Request("http://api.test/api/v1/whoami", {
        headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.42" },
      });
    expect(await (await send(req(), "10.1.2.3")).json()).toEqual({ client: "ip4:198.51.100.42" });
    expect(await (await send(req(), "fd12::1")).json()).toEqual({ client: "ip4:198.51.100.42" });
    expect(await (await send(req(), "203.0.113.5")).json()).toEqual({ client: "ip4:203.0.113.5" });
    expect(cidrReads).toBe(2);
  });

  it("isolates route rate-limit maps when a cheap route saturates maxKeys", async () => {
    const cheap = get("/api/v1/tokens", { limit: { perClient: { perMinute: 60, burst: 20 } } });
    const expensive = echo({
      method: "POST",
      path: "/api/v1/orders",
      access: "public",
      limit: { perClient: { perMinute: 1, burst: 1 } },
      handler: async () => ({ ok: true }),
    });
    const limiter = createRateLimiter({ clock: fixedClock(0), maxKeys: 2 });
    const { send } = setup([cheap, expensive], { limiter });
    expect((await send(post("/api/v1/orders", '{"n":"1"}'), "198.51.100.1")).status).toBe(200);
    for (let i = 0; i < 10; i++) {
      expect(
        (await send(new Request("http://api.test/api/v1/tokens"), `203.0.113.${i}`)).status,
      ).toBe(200);
    }
    expect((await send(post("/api/v1/orders", '{"n":"1"}'), "198.51.100.1")).status).toBe(429);
  });

  it("sends Strict-Transport-Security on all responses only when production is true", async () => {
    const okRoute = get("/api/v1/ok");
    const prod = setup([okRoute], { production: true });
    expect(
      (await prod.send(new Request("http://api.test/api/v1/ok"))).headers.get(
        "strict-transport-security",
      ),
    ).toBe(HSTS_HEADER);
    expect(
      (await prod.send(new Request("http://api.test/missing"))).headers.get(
        "strict-transport-security",
      ),
    ).toBe(HSTS_HEADER);

    const dev = setup([okRoute], { production: false });
    expect(
      (await dev.send(new Request("http://api.test/api/v1/ok"))).headers.get(
        "strict-transport-security",
      ),
    ).toBeNull();
  });
});
