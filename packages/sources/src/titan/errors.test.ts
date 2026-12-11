import { unixMs } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { statusFor } from "../http-source";
import { MAX_BACKOFF_MS } from "../pace";
import { type TitanHttpFailure, titanBackOffMs, titanFailure } from "./errors";

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fail(
  httpStatus: number | null,
  overrides: Partial<TitanHttpFailure> = {},
): TitanHttpFailure {
  return {
    ok: false,
    status: httpStatus === null ? "unavailable" : statusFor(httpStatus),
    startedAt: unixMs(1_700_000_000_000),
    httpStatus,
    body: null,
    retryAfterMs: null,
    headers: null,
    ...overrides,
  };
}

describe("titanFailure", () => {
  it("maps 404 with code -7 and metadata.errors to no_route", () => {
    const body = loadFixture(FIXTURES, "error-no-route.docs.json");
    expect(titanFailure(fail(404, { body }))).toBe("no_route");
  });

  it("keeps 404 without metadata.errors (e.g. invalid wallet) as invalid_response", () => {
    expect(titanFailure(fail(404, { body: { code: -7, message: "bad wallet" } }))).toBe(
      "invalid_response",
    );
    expect(titanFailure(fail(404, { body: null }))).toBe("invalid_response");
  });

  it("maps 401 invalid_api_key and 403 edge errors to unavailable", () => {
    const body = loadFixture(FIXTURES, "error-unauthorized.docs.json");
    expect(titanFailure(fail(401, { body }))).toBe("unavailable");
    expect(titanFailure(fail(403, { body: { message: "Missing Authentication Token" } }))).toBe(
      "unavailable",
    );
  });

  it("maps 429 rate_limited and allowance_exhausted to rate_limited", () => {
    const body = loadFixture(FIXTURES, "error-rate-limited.docs.json");
    expect(titanFailure(fail(429, { body }))).toBe("rate_limited");
    expect(titanFailure(fail(429, { body: { error: { code: "allowance_exhausted" } } }))).toBe(
      "rate_limited",
    );
  });

  it("maps 400, malformed 200, timeouts and 5xx consistently", () => {
    expect(titanFailure(fail(400, { body: { code: 7, message: "out of bounds" } }))).toBe(
      "invalid_response",
    );
    expect(titanFailure(fail(200, { status: "invalid_response" }))).toBe("invalid_response");
    expect(titanFailure(fail(504))).toBe("timeout");
    expect(titanFailure(fail(503))).toBe("unavailable");
  });
});

describe("titanBackOffMs", () => {
  it("uses Retry-After when present, capped at MAX_BACKOFF_MS", () => {
    const body = loadFixture(FIXTURES, "error-rate-limited.docs.json");
    expect(titanBackOffMs(fail(429, { body, retryAfterMs: 12_000 }))).toBe(12_000);
    expect(titanBackOffMs(fail(429, { body, retryAfterMs: 120_000 }))).toBe(MAX_BACKOFF_MS);
  });

  it("falls back to x-ratelimit-reset (relative seconds) when Retry-After is absent", () => {
    const headers = new Headers({ "x-ratelimit-reset": "15" });
    expect(titanBackOffMs(fail(429, { headers }))).toBe(15_000);
    const huge = new Headers({ "x-ratelimit-reset": "3600" });
    expect(titanBackOffMs(fail(429, { headers: huge }))).toBe(MAX_BACKOFF_MS);
  });

  it("backs off MAX_BACKOFF_MS on allowance_exhausted regardless of headers", () => {
    const body = { error: { code: "allowance_exhausted" } };
    expect(titanBackOffMs(fail(429, { body, retryAfterMs: 2_000 }))).toBe(MAX_BACKOFF_MS);
  });

  it("returns null for non-429 or missing/invalid headers", () => {
    expect(titanBackOffMs(fail(503))).toBeNull();
    expect(titanBackOffMs(fail(429))).toBeNull();
    expect(
      titanBackOffMs(fail(429, { headers: new Headers({ "x-ratelimit-reset": "0" }) })),
    ).toBeNull();
    expect(
      titanBackOffMs(fail(429, { headers: new Headers({ "x-ratelimit-reset": "abc" }) })),
    ).toBeNull();
  });
});
