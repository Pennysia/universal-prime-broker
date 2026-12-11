import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { type HttpAnswer, providerCall } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { hashflowBackOffMs, hashflowFailure, isAuthFailure } from "./errors";
import { parseRfqResponse } from "./parse";
import { HASHFLOW_RFQ_PACE } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const URL_RFQ = "https://api.hashflow.com/taker/v3/rfq";

async function callWith(fixture: FixtureResponse, at = Date.UTC(2026, 11, 11, 0, 0, 0)) {
  const clock = fixedClock(at);
  const log = captureLog();
  const { fetch } = fixtureFetch({ [`POST ${URL_RFQ}`]: fixture });
  const result = await providerCall(
    { provider: "hashflow", endpoint: "POST /taker/v3/rfq", url: new URL(URL_RFQ), method: "POST" },
    { fetch, clock, log, signal: new AbortController().signal, timers: null },
  );
  return { result, clock, log };
}

function failed(result: HttpAnswer) {
  if (result.ok) throw new Error("expected HTTP failure");
  return result;
}

describe("hashflowFailure", () => {
  it("maps 403 Cloudflare HTML and 401 to unavailable and logs auth without reading body", async () => {
    const fixture = loadFixture(FIXTURES, "error-auth-403.constructed.json") as FixtureResponse;
    const { result, log } = await callWith(fixture);
    const f = failed(result);
    expect(isAuthFailure(f)).toBe(true);
    expect(hashflowFailure(f, log)).toBe("unavailable");
    expect(
      log.entries.some(
        (e) =>
          e.event === "quote.refused" &&
          e.fields["provider"] === "hashflow" &&
          e.fields["reason"] === "auth",
      ),
    ).toBe(true);

    const { result: r401, log: log401 } = await callWith({ status: 401, body: "unauthorized" });
    expect(hashflowFailure(failed(r401), log401)).toBe("unavailable");
    expect(log401.entries.some((e) => e.fields["reason"] === "auth")).toBe(true);
  });

  it("maps 5xx to unavailable, 408/504 to timeout, and bad 200 or 400 to invalid_response", async () => {
    expect(hashflowFailure(failed((await callWith({ status: 503, body: "down" })).result))).toBe(
      "unavailable",
    );
    expect(hashflowFailure(failed((await callWith({ status: 504, body: "" })).result))).toBe(
      "timeout",
    );
    expect(hashflowFailure(failed((await callWith({ status: 408, body: "" })).result))).toBe(
      "timeout",
    );
    expect(
      hashflowFailure(failed((await callWith({ status: 400, json: { error: "bad" } })).result)),
    ).toBe("invalid_response");
    expect(
      hashflowFailure(failed((await callWith({ status: 200, body: "not-json" })).result)),
    ).toBe("invalid_response");
  });

  it("maps 200 status fail through the parser to no_route", async () => {
    const { result } = await callWith({
      status: 200,
      json: { status: "fail", error: "No quotes available" },
    });
    if (!result.ok) throw new Error("expected 200");
    expect(parseRfqResponse(result.json)).toEqual({
      ok: false,
      status: "no_route",
      reason: "status_fail",
    });
  });
});

describe("hashflowBackOffMs and pace gate", () => {
  it("feeds Retry-After from 429 into the pace gate and caps at MAX_BACKOFF_MS", async () => {
    const fixture = loadFixture(FIXTURES, "error-rate-limited.constructed.json") as FixtureResponse;
    const { result, clock } = await callWith(fixture);
    const f = failed(result);
    expect(hashflowFailure(f)).toBe("rate_limited");
    const backOff = hashflowBackOffMs(f);
    expect(backOff).toBe(12_000);

    const gate = createPaceGate(HASHFLOW_RFQ_PACE, { clock, timers: null });
    gate.rateLimited(backOff);
    const signal = new AbortController().signal;
    expect(await gate.acquire(signal, 0)).toBe("rate_limited");
    clock.advance(11_999);
    expect(await gate.acquire(signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(signal, 0)).toBe("go");

    const huge = await callWith({ status: 429, headers: { "retry-after": "999" }, body: "" });
    expect(hashflowBackOffMs(failed(huge.result))).toBe(MAX_BACKOFF_MS);
  });

  it("returns null without Retry-After so the pace gate uses its 10 s default back-off", async () => {
    const { result, clock } = await callWith({ status: 429, body: "slow down" });
    const f = failed(result);
    expect(hashflowFailure(f)).toBe("rate_limited");
    expect(hashflowBackOffMs(f)).toBeNull();

    const gate = createPaceGate(HASHFLOW_RFQ_PACE, { clock, timers: null });
    gate.rateLimited(hashflowBackOffMs(f));
    const signal = new AbortController().signal;
    clock.advance(HASHFLOW_RFQ_PACE.backOffMs - 1);
    expect(await gate.acquire(signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(signal, 0)).toBe("go");
  });
});
