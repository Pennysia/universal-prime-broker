import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness, runRoute, TEST_PEER } from "./testing";
import type { Route, Schema } from "./types";

interface Order {
  quoteId: string;
}

const orderBody: Schema<Order> = {
  parse: (input) => {
    const quoteId = (input as { quoteId?: unknown } | null)?.quoteId;
    return typeof quoteId === "string" && /^[a-z0-9]{1,16}$/.test(quoteId)
      ? { ok: true, value: { quoteId } }
      : { ok: false, issues: ["quoteId: expected 1-16 lowercase letters or digits"] };
  },
};

/** A sample service route, as a lane would write it. */
const createOrder: Route<unknown, Order, { orderId: string }> = {
  method: "POST",
  path: "/api/v1/orders",
  access: "public",
  limit: { perClient: { perMinute: 10, burst: 2 }, global: { concurrency: 4 } },
  body: { schema: orderBody, maxBytes: 256 },
  cache: "no-store",
  deadlineMs: 8000,
  handler: async (ctx) => {
    ctx.log.info("order.built", { quote: ctx.body.quoteId });
    return { orderId: `o-${ctx.body.quoteId}` };
  },
};

function options() {
  const clock = fixedClock();
  return { clock, log: captureLog(), timers: fakeTimers(clock) };
}

describe("routeHarness", () => {
  it("drives a sample route through parse, limit and respond", async () => {
    const opts = options();
    const app = routeHarness(createOrder, opts);

    const bad = await app.fetch(jsonPost("/api/v1/orders", { quoteId: "NOT OK" }));
    expect(bad.status).toBe(400);
    expect(await errorCode(bad)).toBe("bad_request");

    const ok = await app.fetch(jsonPost("/api/v1/orders", { quoteId: "q1" }));
    expect(ok.status).toBe(200);
    expect(await errorCode(ok)).toBeNull();
    expect(await ok.json()).toEqual({ orderId: "o-q1" });
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");

    await app.fetch(jsonPost("/api/v1/orders", { quoteId: "q2" }));
    const limited = await app.fetch(jsonPost("/api/v1/orders", { quoteId: "q3" }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("6");

    // Another client has its own bucket.
    expect(
      (await app.fetch(jsonPost("/api/v1/orders", { quoteId: "q4" }), "10.9.9.9")).status,
    ).toBe(200);
    expect(app.global.inUse("POST /api/v1/orders")).toBe(0);

    const built = opts.log.entries.filter((entry) => entry.event === "order.built");
    expect(built.map((entry) => entry.fields["quote"])).toEqual(["q1", "q2", "q4"]);
    expect(built[0]?.fields["requestId"]).toEqual(expect.any(String));
  });

  it("refuses a cross-site POST, as production does", async () => {
    const response = await runRoute(
      createOrder,
      jsonPost("/api/v1/orders", { quoteId: "q1" }, { "sec-fetch-site": "cross-site" }),
      options(),
    );
    expect(response.status).toBe(403);
  });

  it("serves GET paths and internal routes with the token it was given", async () => {
    const status: Route = {
      method: "GET",
      path: "/internal/ping",
      access: "internal",
      limit: { perClient: { perMinute: 30, burst: 30 } },
      cache: "no-store",
      deadlineMs: 2000,
      handler: async (ctx) => ({ client: ctx.client }),
    };
    const token = "t".repeat(32);
    expect((await runRoute(status, "/internal/ping", options())).status).toBe(503);
    const app = routeHarness([status], { ...options(), internalToken: token });
    expect((await app.fetch("/internal/ping")).status).toBe(401);
    const authed = new Request("http://api.test/internal/ping", {
      headers: { authorization: `Bearer ${token}` },
    });
    const response = await app.fetch(authed);
    expect(await response.json()).toEqual({ client: `ip4:${TEST_PEER}` });
  });
});
