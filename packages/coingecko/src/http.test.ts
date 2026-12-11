import { unixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  errorCodeOf,
  HTTP_TIMEOUT_MS,
  type HttpRequest,
  httpJson,
  MAX_BODY_BYTES,
  MAX_RETRY_AFTER_MS,
  parseRetryAfter,
} from "./http";

const URL_ = "https://api.coingecko.com/api/v3/simple/token_price/solana?vs_currencies=usd";
const KEY = "test-key-never-logged";
const request: HttpRequest = {
  url: new URL(URL_),
  host: "coins",
  endpoint: "CG simple token_price",
  headers: { "x-cg-demo-api-key": KEY },
};

function setup(fetch: FetchFn) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  return { deps: { fetch, clock, timers, log }, clock, timers, log };
}

const answer = (fixture: FixtureResponse) =>
  setup(fixtureFetch({ [`GET ${URL_}`]: fixture }).fetch);

describe("httpJson outcomes", () => {
  it.each([
    ["200 JSON", { json: { a: 1 } }, "ok", null, null],
    [
      "429 with Retry-After",
      { status: 429, headers: { "retry-after": "7" } },
      "rate_limited",
      7_000,
      null,
    ],
    [
      "429 with Retry-After: 0",
      { status: 429, headers: { "retry-after": "0" } },
      "rate_limited",
      null,
      null,
    ],
    ["429 without Retry-After", { status: 429 }, "rate_limited", null, null],
    ["404", { status: 404, json: { error: "not found" } }, "not_found", null, null],
    ["401", { status: 401, json: { status: { error_code: 10002 } } }, "plan_error", null, 10002],
    ["403", { status: 403, body: "error code: 1020" }, "plan_error", null, null],
    [
      "400 with 10011",
      { status: 400, json: { status: { error_code: 10011, error_message: "x" } } },
      "plan_error",
      null,
      10011,
    ],
    ["400 with 10012", { status: 400, json: { error_code: 10012 } }, "plan_error", null, 10012],
    [
      "400 with 10005",
      { status: 400, json: { status: { error_code: 10005 } } },
      "plan_error",
      null,
      10005,
    ],
    [
      "400 with 10014",
      { status: 400, json: { status: { error_code: 10014 } } },
      "bad_response",
      null,
      10014,
    ],
    ["200 carrying 10010", { json: { status: { error_code: 10010 } } }, "plan_error", null, 10010],
    ["500", { status: 500 }, "unreachable", null, null],
    ["503", { status: 503 }, "unreachable", null, null],
    ["408", { status: 408 }, "unreachable", null, null],
    [
      "302",
      { status: 302, headers: { location: "https://elsewhere.example/" } },
      "bad_response",
      null,
      null,
    ],
    ["200 not JSON", { body: "<html>" }, "bad_response", null, null],
    ["200 empty", { body: "" }, "bad_response", null, null],
  ] as const)("%s", async (_name, fixture, outcome, retryAfterMs, errorCode) => {
    const { deps } = answer(fixture as FixtureResponse);
    const result = await httpJson(request, deps);
    if (outcome === "ok") {
      expect(result).toEqual({
        ok: true,
        json: { a: 1 },
        status: 200,
        fetchedAt: deps.clock.now(),
      });
      return;
    }
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(outcome);
    expect(result.retryAfterMs).toBe(retryAfterMs);
    expect(result.errorCode).toBe(errorCode);
  });

  it("asks fetch to refuse redirects and sends the key header", async () => {
    const fake = fixtureFetch({ [`GET ${URL_}`]: { json: {} } });
    const { deps } = setup(fake.fetch);
    await httpJson(request, deps);
    expect(fake.calls[0]?.request.redirect).toBe("error");
    expect(fake.calls[0]?.request.headers.get("x-cg-demo-api-key")).toBe(KEY);
  });

  it("maps a network failure to unreachable", async () => {
    const { deps } = setup(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await httpJson(request, deps)).toMatchObject({ ok: false, reason: "unreachable" });
  });

  it("times out after 6 s on injected timers", async () => {
    const { deps, timers } = setup(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const pending = httpJson(request, deps);
    timers.tick(HTTP_TIMEOUT_MS - 1);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    timers.tick(1);
    expect(await pending).toMatchObject({ ok: false, reason: "unreachable", status: null });
    expect(timers.pending()).toBe(0);
  });

  it("refuses a body over 2 MiB, declared or streamed, and cancels a declared oversized body", async () => {
    const big = "x".repeat(MAX_BODY_BYTES + 1);
    let cancelled = false;
    const declaredStream = new ReadableStream({
      cancel() {
        cancelled = true;
      },
    });
    const declared = setup(
      async () =>
        new Response(declaredStream, {
          status: 200,
          headers: { "content-length": String(MAX_BODY_BYTES + 1) },
        }),
    );
    expect(await httpJson(request, declared.deps)).toMatchObject({ reason: "bad_response" });
    expect(cancelled).toBe(true);
    const streamed = answer({ body: `"${big}"` });
    expect(await httpJson(request, streamed.deps)).toMatchObject({ reason: "bad_response" });
  });

  it("caps Retry-After on a 429 at MAX_RETRY_AFTER_MS", async () => {
    const { deps } = answer({ status: 429, headers: { "retry-after": "86400" } });
    expect(await httpJson(request, deps)).toMatchObject({
      ok: false,
      reason: "rate_limited",
      retryAfterMs: MAX_RETRY_AFTER_MS,
    });
  });

  it("logs host, template, status and outcome, never the URL, query or key", async () => {
    const { deps, log } = answer({ status: 429, headers: { "retry-after": "3" } });
    await httpJson(request, deps);
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]).toMatchObject({
      event: "upstream.call",
      fields: {
        host: "api.coingecko.com",
        endpoint: "CG simple token_price",
        status: 429,
        outcome: "rate_limited",
      },
    });
    const text = JSON.stringify(log.entries);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("vs_currencies");
  });
});

describe("helpers", () => {
  const now = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));

  it("parses Retry-After seconds and dates; ≤ 0 is absent and large values are capped", () => {
    expect(parseRetryAfter("12", now)).toBe(12_000);
    expect(parseRetryAfter("0", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(new Date(now + 5_000).toUTCString(), now)).toBe(5_000);
    expect(parseRetryAfter(new Date(now - 5_000).toUTCString(), now)).toBeNull();
    expect(parseRetryAfter("999999", now)).toBe(MAX_RETRY_AFTER_MS);
    expect(parseRetryAfter(new Date(now + 24 * 60 * 60_000).toUTCString(), now)).toBe(
      MAX_RETRY_AFTER_MS,
    );
  });

  it("reads error_code at the top level or under status", () => {
    expect(errorCodeOf({ error_code: 10012 })).toBe(10012);
    expect(errorCodeOf({ status: { error_code: 10011 } })).toBe(10011);
    expect(errorCodeOf({ error: "x" })).toBeNull();
    expect(errorCodeOf(null)).toBeNull();
  });
});
