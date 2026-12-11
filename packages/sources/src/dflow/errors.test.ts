import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { type HttpAnswer, statusFor } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { dflowBackOffMs, dflowFailure } from "./errors";

type Failed = Extract<HttpAnswer, { ok: false }>;

const NOW = 1_765_450_000_000;

function failed(
  httpStatus: number | null,
  extra: Partial<Omit<Failed, "ok" | "httpStatus">> = {},
): Failed {
  return {
    ok: false,
    status: httpStatus === null ? "unavailable" : statusFor(httpStatus),
    startedAt: unixMs(NOW),
    httpStatus,
    body: null,
    retryAfterMs: null,
    headers: null,
    ...extra,
  };
}

describe("dflowFailure", () => {
  it.each([
    "route_not_found",
    "price_impact_too_high",
    "use_order_endpoint_for_prediction_markets",
    "route_is_empty",
    "route_too_long",
  ])("maps HTTP 400 with code %s to no_route", (code) => {
    expect(dflowFailure(failed(400, { body: { code, msg: "no route" } }))).toBe("no_route");
  });

  it("maps non-route HTTP 400 and malformed 400 bodies to invalid_response", () => {
    expect(
      dflowFailure(failed(400, { body: { code: "invalid_input_mint", msg: "bad mint" } })),
    ).toBe("invalid_response");
    expect(dflowFailure(failed(400, { body: null }))).toBe("invalid_response");
    expect(dflowFailure(failed(200, { status: "invalid_response" }))).toBe("invalid_response");
  });

  it("maps auth failures (401/403), 5xx, timeouts, and 429 accurately", () => {
    expect(dflowFailure(failed(401))).toBe("unavailable");
    expect(dflowFailure(failed(403))).toBe("unavailable");
    expect(dflowFailure(failed(500, { body: { code: "failed_to_compute_route" } }))).toBe(
      "unavailable",
    );
    expect(dflowFailure(failed(503, { body: { code: "amm_map_lagging" } }))).toBe("unavailable");
    expect(dflowFailure(failed(504, { body: { code: "request_timed_out" } }))).toBe("timeout");
    expect(dflowFailure(failed(429, { retryAfterMs: 5_000 }))).toBe("rate_limited");
  });
});

describe("dflowBackOffMs", () => {
  it("feeds Retry-After (capped at MAX_BACKOFF_MS) into the pace gate", async () => {
    const clock = fixedClock(NOW);
    const gate = createPaceGate({ intervalMs: 200, backOffMs: 10_000 }, { clock, timers: null });

    const ans = failed(429, { retryAfterMs: 12_000 });
    const wait = dflowBackOffMs(ans, clock.now());
    expect(wait).toBe(12_000);
    gate.rateLimited(wait);

    const ac = new AbortController();
    expect(await gate.acquire(ac.signal, 0)).toBe("rate_limited");
    clock.advance(11_999);
    expect(await gate.acquire(ac.signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(ac.signal, 0)).toBe("go");
  });

  it("caps excessive Retry-After, falls back to x-ratelimit-reset, and ignores non-429", () => {
    expect(dflowBackOffMs(failed(429, { retryAfterMs: 999_000 }), NOW)).toBe(MAX_BACKOFF_MS);
    const resetSec = String(Math.floor(NOW / 1000) + 15);
    expect(
      dflowBackOffMs(failed(429, { headers: new Headers({ "x-ratelimit-reset": resetSec }) }), NOW),
    ).toBe(15_000);
    expect(dflowBackOffMs(failed(429), NOW)).toBeNull();
    expect(dflowBackOffMs(failed(503, { retryAfterMs: 5_000 }), NOW)).toBeNull();
  });
});
