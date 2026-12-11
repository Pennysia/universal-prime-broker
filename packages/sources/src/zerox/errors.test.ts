import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { parseRetryAfter, statusFor } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { type ZeroxHttpFailure, zeroxBackOffMs, zeroxFailure } from "./errors";

function failed(
  httpStatus: number | null,
  extra: Partial<Pick<ZeroxHttpFailure, "status" | "body" | "retryAfterMs" | "headers">> = {},
): ZeroxHttpFailure {
  return {
    ok: false,
    status: extra.status ?? (httpStatus === null ? "unavailable" : statusFor(httpStatus)),
    startedAt: unixMs(1_700_000_000_000),
    httpStatus,
    body: extra.body ?? null,
    retryAfterMs: extra.retryAfterMs ?? null,
    headers: extra.headers ?? null,
  };
}

describe("zeroxFailure", () => {
  it("maps 400 no-route / liquidity errors to no_route", () => {
    expect(
      zeroxFailure(
        failed(400, { body: { code: "NO_ROUTE_FOUND", error: "No route found", zid: "abc" } }),
      ),
    ).toBe("no_route");
    expect(
      zeroxFailure(
        failed(400, { body: { code: "BAD_REQUEST", error: "Insufficient liquidity for pair" } }),
      ),
    ).toBe("no_route");
    expect(
      zeroxFailure(failed(422, { body: { code: "NO_LIQUIDITY", error: "No liquidity" } })),
    ).toBe("no_route");
  });

  it("maps other 400/422 errors and malformed 200 bodies to invalid_response", () => {
    expect(
      zeroxFailure(failed(400, { body: { code: "INVALID_INPUT", error: "Bad mint address" } })),
    ).toBe("invalid_response");
    expect(
      zeroxFailure(
        failed(400, { body: { code: "INVALID_INPUT", error: "Unknown liquidity source" } }),
      ),
    ).toBe("invalid_response");
    expect(
      zeroxFailure(
        failed(422, { body: { code: "BAD_REQUEST", error: "Liquidity router schema error" } }),
      ),
    ).toBe("invalid_response");
    expect(zeroxFailure(failed(400, { body: null }))).toBe("invalid_response");
    expect(zeroxFailure(failed(200, { status: "invalid_response" }))).toBe("invalid_response");
  });

  it("maps auth failures (401/403) and 5xx to unavailable", () => {
    expect(zeroxFailure(failed(401, { body: { message: "No API key found in request" } }))).toBe(
      "unavailable",
    );
    expect(zeroxFailure(failed(403, { body: { message: "Forbidden" } }))).toBe("unavailable");
    expect(zeroxFailure(failed(500, { body: { code: "INTERNAL", error: "boom" } }))).toBe(
      "unavailable",
    );
    expect(zeroxFailure(failed(503))).toBe("unavailable");
  });

  it("maps 429 to rate_limited and 408/504/network timeout to timeout", () => {
    expect(zeroxFailure(failed(429))).toBe("rate_limited");
    expect(zeroxFailure(failed(408))).toBe("timeout");
    expect(zeroxFailure(failed(504))).toBe("timeout");
    expect(zeroxFailure(failed(null, { status: "timeout" }))).toBe("timeout");
  });
});

describe("zeroxBackOffMs", () => {
  const now = 1_700_000_000_000;

  it("prefers Retry-After and feeds it into the pace gate", async () => {
    const clock = fixedClock(now);
    const gate = createPaceGate({ intervalMs: 200, backOffMs: 10_000 }, { clock, timers: null });
    const retryAfterMs = parseRetryAfter("15", now);
    const ms = zeroxBackOffMs(failed(429, { retryAfterMs }), now);
    expect(ms).toBe(15_000);
    gate.rateLimited(ms);
    const signal = new AbortController().signal;
    expect(await gate.acquire(signal, 0)).toBe("rate_limited");
    clock.advance(14_999);
    expect(await gate.acquire(signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(signal, 0)).toBe("go");
  });

  it("falls back to x-ratelimit-reset and caps at MAX_BACKOFF_MS", () => {
    const reset = String(Math.floor(now / 1000) + 12);
    expect(
      zeroxBackOffMs(failed(429, { headers: new Headers({ "x-ratelimit-reset": reset }) }), now),
    ).toBe(12_000);
    expect(zeroxBackOffMs(failed(429, { retryAfterMs: 999_000 }), now)).toBe(MAX_BACKOFF_MS);
    expect(zeroxBackOffMs(failed(429, { headers: new Headers() }), now)).toBeNull();
    expect(zeroxBackOffMs(failed(500, { retryAfterMs: 5_000 }), now)).toBeNull();
  });
});
