import { secretUrl } from "@upb/config/secret";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../http/testing";
import {
  createLogger,
  DECLARED_EVENTS,
  FORBIDDEN_FIELDS,
  normalise,
  originOf,
  redact,
} from "./log";

// Secret-shaped values are assembled at runtime, so the tree never holds one (rules test).
const KEY = ["k9", "Zq", "x".repeat(22)].join("");
const CG_KEY = `CG-${"A1b2".repeat(6)}`;

function sink(level: "debug" | "info" | "warn" | "error" = "debug") {
  const lines: string[] = [];
  const log = createLogger({ level, write: (line) => lines.push(line), now: () => 0 });
  const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { log, lines, parsed };
}

describe("redact", () => {
  it.each([
    [`Authorization: Bearer ${KEY}`, "Authorization: Bearer ***"],
    [`bearer ${KEY}`, "Bearer ***"],
    [`api-key=${KEY}`, "api-key=***"],
    [`apiKey: ${KEY}`, "apiKey: ***"],
    [`x_cg_pro_api_key=${KEY}`, "x_cg_pro_api_key=***"],
    [`x-cg-demo-api-key: ${KEY}`, "x-cg-demo-api-key: ***"],
    [`key ${CG_KEY} rejected`, "key CG-*** rejected"],
    [`https://mainnet.helius-rpc.com/?api-key=${KEY}`, "https://mainnet.helius-rpc.com"],
    [`fetch https://rpc.example.com/v2/${KEY} failed`, "fetch https://rpc.example.com failed"],
    ["https://api.jup.ag/swap/v2/build?inputMint=So11&amount=1", "https://api.jup.ag"],
    [`fetch https://user:${KEY}@rpc.example.com/v1 failed`, "fetch https://rpc.example.com failed"],
    [`https://${KEY}@rpc.example.com`, "https://rpc.example.com"],
    [`wss://mainnet.helius-rpc.com/?api-key=${KEY}`, "wss://mainnet.helius-rpc.com"],
    [`wss://user:${KEY}@rpc.example.com/ws`, "wss://rpc.example.com"],
    [`Authorization: Basic ${btoa(`user:${KEY}`)}`, "Authorization: Basic ***"],
    ["Basic plan resolved", "Basic plan resolved"],
    ["plain text stays", "plain text stays"],
  ])("%s", (input, expected) => {
    expect(redact(input)).toBe(expected);
    expect(redact(input)).not.toContain(KEY);
  });

  it("caps long strings", () => {
    expect(redact("a".repeat(2000)).length).toBe(501);
  });
});

describe("createLogger", () => {
  it("writes one JSON line per event with time, level and event", () => {
    const { log, parsed } = sink();
    log.info("boot.listening", { host: "127.0.0.1", port: 4020 });
    expect(parsed()).toEqual([
      {
        time: "1970-01-01T00:00:00.000Z",
        level: "info",
        event: "boot.listening",
        host: "127.0.0.1",
        port: 4020,
      },
    ]);
  });

  it("filters by level", () => {
    const { log, parsed } = sink("warn");
    log.debug("quote.debug");
    log.info("quote.info");
    log.warn("quote.warn");
    log.error("quote.error");
    expect(parsed().map((line) => line["event"])).toEqual(["quote.warn", "quote.error"]);
  });

  it("keeps only the declared fields of a declared event", () => {
    const { log, parsed } = sink();
    log.info("http.request", {
      route: "/healthz",
      status: 200,
      ms: 1,
      requestId: "ab",
      errorCode: "rate_limited",
      wallet: "W",
    });
    expect(parsed()[0]).not.toHaveProperty("wallet");
    expect(Object.keys(parsed()[0] ?? {}).sort()).toEqual(
      ["errorCode", "event", "level", "ms", "requestId", "route", "status", "time"].sort(),
    );
  });

  it("keeps requestId on http.crash and http.overrun and provider on upstream.call", () => {
    const { log, parsed } = sink();
    log.error("http.crash", {
      route: "/api/v1/quote",
      errorClass: "TypeError",
      errorCode: null,
      requestId: "req-1",
    });
    log.warn("http.overrun", { route: "/api/v1/quote", requestId: "req-2" });
    log.warn("upstream.call", {
      host: "quote-api.jup.ag",
      provider: "jupiter",
      endpoint: "GET /quote",
      status: 503,
      ms: 42,
      outcome: "http_error",
    });
    expect(parsed()).toEqual([
      expect.objectContaining({
        event: "http.crash",
        route: "/api/v1/quote",
        errorClass: "TypeError",
        errorCode: null,
        requestId: "req-1",
      }),
      expect.objectContaining({
        event: "http.overrun",
        route: "/api/v1/quote",
        requestId: "req-2",
      }),
      expect.objectContaining({
        event: "upstream.call",
        host: "quote-api.jup.ag",
        provider: "jupiter",
        endpoint: "GET /quote",
        status: 503,
        ms: 42,
        outcome: "http_error",
      }),
    ]);
  });

  it("declares no identity or credential field for any event", () => {
    for (const fields of Object.values(DECLARED_EVENTS)) {
      for (const name of fields) expect(FORBIDDEN_FIELDS.has(normalise(name))).toBe(false);
    }
  });

  it("keeps no field of an undeclared event, only how many were dropped", () => {
    const { log, lines, parsed } = sink();
    log.info("order.never_declared", {
      wallet: "W4LL3T",
      signedTx: "AAAASIGNED",
      body: "secretbody",
      url: "https://a.example/c?k=1",
      skipped: undefined,
    });
    log.info("report.never_declared");
    expect(parsed()).toEqual([
      {
        time: "1970-01-01T00:00:00.000Z",
        level: "info",
        event: "order.never_declared",
        undeclaredFields: 4,
      },
      { time: "1970-01-01T00:00:00.000Z", level: "info", event: "report.never_declared" },
    ]);
    for (const leak of ["W4LL3T", "AAAASIGNED", "secretbody", "a.example"])
      expect(lines.join("\n")).not.toContain(leak);
  });

  it("is not fooled by Object prototype names", () => {
    const { log, parsed } = sink();
    log.info("http.constructor" as "http.request", { wallet: "W" });
    expect(parsed()[0]).toEqual(expect.objectContaining({ undeclaredFields: 1 }));
  });

  it("redacts the string fields of a declared event", () => {
    const { log, lines } = sink();
    log.warn("upstream.call", {
      host: "pro-api.coingecko.com",
      endpoint: "/simple/price",
      status: 401,
      ms: Number.NaN,
      outcome: `GET https://pro-api.coingecko.com/api/v3/simple?x_cg_pro_api_key=${KEY} 401`,
    });
    const text = lines.join("\n");
    for (const leak of [KEY, "/api/v3/simple?"]) expect(text).not.toContain(leak);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      outcome: "GET https://pro-api.coingecko.com 401",
      ms: null,
    });
  });

  it("logs a SecretUrl as its origin only", () => {
    const rpc = secretUrl(`https://rpc.example.com/v1/${KEY}?api-key=${KEY}`);
    const { log, lines } = sink();
    log.info("boot.config", { solanaRpc: String(rpc), sender: originOf(rpc) });
    expect(lines.join("")).not.toContain(KEY);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ sender: "https://rpc.example.com" });
  });

  it("never throws when the sink does", () => {
    const log = createLogger({
      level: "info",
      write: () => {
        throw new Error("EPIPE");
      },
      now: () => 0,
    });
    expect(() => log.info("boot.listening", { host: "h", port: 1 })).not.toThrow();
  });
});

describe("access log through the router", () => {
  it("never carries the query string or the client IP", async () => {
    const { log, lines, parsed } = sink();
    const clock = fixedClock(0);
    const app = routeHarness(
      {
        method: "GET",
        path: "/api/v1/orders/:id",
        access: "public",
        limit: { perClient: { perMinute: 60, burst: 5 } },
        cache: "no-store",
        deadlineMs: 1000,
        handler: async () => ({ ok: true }),
      },
      { clock, log, timers: fakeTimers(clock), trustedProxyHops: 1, peer: "127.0.0.1" },
    );
    const request = new Request(`http://api.test/api/v1/orders/o123?wallet=W4LL3T&api-key=${KEY}`, {
      headers: { "x-forwarded-for": "203.0.113.77" },
    });
    expect((await app.fetch(request)).status).toBe(200);
    const text = lines.join("\n");
    for (const leak of ["W4LL3T", KEY, "203.0.113.77", "127.0.0.1", "o123"]) {
      expect(text).not.toContain(leak);
    }
    expect(parsed()).toEqual([
      expect.objectContaining({ event: "http.request", route: "/api/v1/orders/:id", status: 200 }),
    ]);
  });

  it("preserves requestId on http.crash and errorCode on error http.request lines", async () => {
    const { log, parsed } = sink();
    const clock = fixedClock(0);
    const app = routeHarness(
      {
        method: "GET",
        path: "/api/v1/boom",
        access: "public",
        limit: { perClient: { perMinute: 60, burst: 5 } },
        cache: "no-store",
        deadlineMs: 1000,
        handler: async () => {
          throw new TypeError("boom");
        },
      },
      { clock, log, timers: fakeTimers(clock) },
    );
    const res = await app.fetch(new Request("http://api.test/api/v1/boom"));
    expect(res.status).toBe(500);
    const requestId = res.headers.get("x-request-id");
    expect(parsed()).toEqual([
      expect.objectContaining({ event: "http.crash", route: "/api/v1/boom", requestId }),
      expect.objectContaining({
        event: "http.request",
        route: "/api/v1/boom",
        status: 500,
        requestId,
        errorCode: "internal",
      }),
    ]);
  });
});
