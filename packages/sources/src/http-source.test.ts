import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  type HttpDeps,
  MAX_PROVIDER_BODY_BYTES,
  parseRetryAfter,
  providerCall,
  statusFor,
} from "./http-source";

const URL_A = "https://example.test/v1/quote?a=1";
const call = { provider: "jupiter" as const, endpoint: "GET /v1/quote", url: new URL(URL_A) };

function setup(routes: Parameters<typeof fixtureFetch>[0], signal = new AbortController().signal) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const deps: HttpDeps = { fetch, clock, log, signal, timers };
  return { clock, timers, log, calls, deps };
}

describe("providerCall", () => {
  it("stamps startedAt before the fetch and returns the JSON", async () => {
    const { clock, deps } = setup({
      [`GET ${URL_A}`]: () => {
        clock.advance(400);
        return { json: { out: "5" } };
      },
    });
    const before = clock.now();
    const answer = await providerCall({ ...call, method: "GET" }, deps);
    expect(answer).toMatchObject({ ok: true, json: { out: "5" }, startedAt: before });
  });

  it.each([
    [429, "rate_limited"],
    [408, "timeout"],
    [504, "timeout"],
    [500, "unavailable"],
    [503, "unavailable"],
    [401, "unavailable"],
    [400, "invalid_response"],
    [422, "invalid_response"],
    [302, "invalid_response"],
  ] as const)("maps HTTP %i to %s and keeps the JSON body", async (status, expected) => {
    const { deps } = setup({ [`GET ${URL_A}`]: { status, json: { error: "x" } } });
    const answer = await providerCall({ ...call, method: "GET" }, deps);
    expect(answer).toMatchObject({ ok: false, status: expected, httpStatus: status });
    if (!answer.ok) expect(answer.body).toEqual({ error: "x" });
    expect(statusFor(status)).toBe(expected);
  });

  it("reads Retry-After on a 429, treating 0 as absent", async () => {
    const { deps } = setup({
      [`GET ${URL_A}`]: { status: 429, body: "slow down", headers: { "retry-after": "3" } },
    });
    const answer = await providerCall({ ...call, method: "GET" }, deps);
    expect(answer).toMatchObject({ ok: false, retryAfterMs: 3000, body: null });
    expect(parseRetryAfter("0", 0)).toBeNull();
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
  });

  it("refuses a body that is not JSON, empty or over the cap", async () => {
    for (const body of ["<html>", "", "x".repeat(MAX_PROVIDER_BODY_BYTES + 1)]) {
      const { deps } = setup({ [`GET ${URL_A}`]: { body } });
      expect(await providerCall({ ...call, method: "GET" }, deps)).toMatchObject({
        ok: false,
        status: "invalid_response",
        httpStatus: 200,
      });
    }
  });

  it("refuses a body whose declared length is over the cap without reading it", async () => {
    const { deps } = setup({
      [`GET ${URL_A}`]: () =>
        new Response("{}", { headers: { "content-length": String(MAX_PROVIDER_BODY_BYTES + 1) } }),
    });
    expect(await providerCall({ ...call, method: "GET" }, deps)).toMatchObject({
      status: "invalid_response",
    });
  });

  it("maps a network error to unavailable", async () => {
    const { deps } = setup({
      [`GET ${URL_A}`]: () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await providerCall({ ...call, method: "GET" }, deps)).toMatchObject({
      ok: false,
      status: "unavailable",
      httpStatus: null,
    });
  });

  it("times out on its own timer and clears it otherwise", async () => {
    const hanging = (request: Request) =>
      new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const { deps, timers } = setup({ [`GET ${URL_A}`]: hanging });
    const pending = providerCall({ ...call, method: "GET", timeoutMs: 1000 }, deps);
    await Promise.resolve();
    timers.tick(1000);
    expect(await pending).toMatchObject({ ok: false, status: "timeout" });
    expect(timers.pending()).toBe(0);

    const ok = setup({ [`GET ${URL_A}`]: { json: {} } });
    await providerCall({ ...call, method: "GET" }, ok.deps);
    expect(ok.timers.pending()).toBe(0);
  });

  it("follows the caller's abort, before and during the call", async () => {
    const before = new AbortController();
    before.abort();
    const first = setup({ [`GET ${URL_A}`]: { json: {} } }, before.signal);
    expect(await providerCall({ ...call, method: "GET" }, first.deps)).toMatchObject({
      status: "timeout",
    });
    expect(first.calls).toHaveLength(0);

    const during = new AbortController();
    const second = setup(
      {
        [`GET ${URL_A}`]: (request: Request) =>
          new Promise<Response>((_, reject) => {
            request.signal.addEventListener("abort", () => reject(new Error("aborted")));
            during.abort();
          }),
      },
      during.signal,
    );
    expect(await providerCall({ ...call, method: "GET" }, second.deps)).toMatchObject({
      status: "timeout",
    });
  });

  it("posts JSON, refuses redirects, and logs no URL, query or body", async () => {
    const { deps, calls, log } = setup({ [`POST ${URL_A}`]: { json: { ok: 1 } } });
    await providerCall(
      { ...call, endpoint: "POST /v1/swap", method: "POST", body: { secret: "taker" } },
      deps,
    );
    const request = calls[0]?.request;
    expect(request?.redirect).toBe("error");
    expect(request?.headers.get("content-type")).toBe("application/json");
    expect(await request?.json()).toEqual({ secret: "taker" });
    expect(log.entries).toHaveLength(1);
    const logged = JSON.stringify(log.entries);
    expect(logged).not.toContain("a=1");
    expect(logged).not.toContain("taker");
    expect(log.entries[0]?.fields).toMatchObject({
      host: "example.test",
      endpoint: "POST /v1/swap",
      status: 200,
      outcome: "ok",
    });
  });

  it("runs without timers, bounded only by the caller's signal", async () => {
    const { deps } = setup({ [`GET ${URL_A}`]: { json: [1] } });
    expect(await providerCall({ ...call, method: "GET" }, { ...deps, timers: null })).toMatchObject(
      { ok: true, json: [1] },
    );
  });
});
