import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { HttpAnswer, ProviderFailure } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { bitgetEnvelopeFailure, bitgetHttpFailure, statusForBitgetCode } from "./errors";
import { BITGET_PACE } from "./program";

type FailedHttp = Extract<HttpAnswer, { ok: false }>;

function failed(
  httpStatus: number | null,
  status: ProviderFailure,
  extra: { body?: unknown; retryAfterMs?: number | null; headers?: Headers | null } = {},
): FailedHttp {
  return {
    ok: false,
    status,
    startedAt: unixMs(1_765_450_000_000),
    httpStatus,
    body: extra.body ?? null,
    retryAfterMs: extra.retryAfterMs ?? null,
    headers: extra.headers ?? null,
  };
}

describe("bitget error mapping", () => {
  it.each([80002, 80003, 80005, 80009, 80010, 80012, 80013, 80020, 80022, 80023, 80024])(
    "maps no-route error_code %d to no_route",
    (code) => {
      expect(statusForBitgetCode(code)).toBe("no_route");
      expect(
        bitgetEnvelopeFailure({ status: 1, error_code: code, data: null, msg: "no route" }),
      ).toEqual({
        status: "no_route",
        reason: `code_${code}`,
        rateLimited: false,
        retryAfterMs: null,
      });
    },
  );

  it.each([80000, 80001, 80007, 80016, 80019])(
    "maps internal/auth/partner/balance error_code %d to unavailable",
    (code) => {
      expect(statusForBitgetCode(code)).toBe("unavailable");
      expect(bitgetEnvelopeFailure({ status: 1, error_code: code, data: null })).toEqual({
        status: "unavailable",
        reason: `code_${code}`,
        rateLimited: false,
        retryAfterMs: null,
      });
    },
  );

  it.each([80004, 80006, 80018, 80028, 80029, 80030, 99999])(
    "maps request/parameter/unknown error_code %d to invalid_response",
    (code) => {
      expect(statusForBitgetCode(code)).toBe("invalid_response");
      expect(bitgetEnvelopeFailure({ status: 1, error_code: code, data: null })).toEqual({
        status: "invalid_response",
        reason: `code_${code}`,
        rateLimited: false,
        retryAfterMs: null,
      });
    },
  );

  it("accepts clean HTTP 200 envelopes and rejects malformed ones", () => {
    expect(bitgetEnvelopeFailure({ status: 0, data: {} })).toBeNull();
    expect(bitgetEnvelopeFailure({ status: 0, error_code: 0, data: {} })).toBeNull();
    expect(bitgetEnvelopeFailure({ status: 0, error_code: 80012, data: null })).toEqual({
      status: "no_route",
      reason: "code_80012",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(bitgetEnvelopeFailure("not-json-object")?.status).toBe("invalid_response");
    expect(bitgetEnvelopeFailure({ data: {} })?.reason).toBe("missing_status");
    expect(bitgetEnvelopeFailure({ status: 1, data: null })?.reason).toBe("status_1");
  });

  it("maps HTTP 429 with Retry-After (capped at MAX_BACKOFF_MS) and blocks the pace gate", async () => {
    const clock = fixedClock(unixMs(1_765_450_000_000));
    const gate = createPaceGate(BITGET_PACE, { clock, timers: null });

    const mapped = bitgetHttpFailure(
      failed(429, "rate_limited", {
        retryAfterMs: 12_000,
        headers: new Headers({ "retry-after": "12" }),
      }),
      clock.now(),
    );
    expect(mapped).toEqual({
      status: "rate_limited",
      reason: "http_429",
      rateLimited: true,
      retryAfterMs: 12_000,
    });

    gate.rateLimited(mapped.retryAfterMs);
    expect(await gate.acquire(new AbortController().signal, 0)).toBe("rate_limited");
    clock.advance(11_999);
    expect(await gate.acquire(new AbortController().signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(new AbortController().signal, 0)).toBe("go");

    // Huge Retry-After is capped at MAX_BACKOFF_MS
    const capped = bitgetHttpFailure(
      failed(429, "rate_limited", { retryAfterMs: 999_000 }),
      clock.now(),
    );
    expect(capped.retryAfterMs).toBe(MAX_BACKOFF_MS);

    // Missing Retry-After leaves retryAfterMs null (pace gate uses BITGET_PACE.backOffMs)
    const absent = bitgetHttpFailure(failed(429, "rate_limited"), clock.now());
    expect(absent).toEqual({
      status: "rate_limited",
      reason: "http_429",
      rateLimited: true,
      retryAfterMs: null,
    });
  });

  it("maps HTTP 401/403 auth failures, 408/504 timeouts, 5xx unavailable, and 400 bad responses", () => {
    const now = 1_765_450_000_000;
    expect(bitgetHttpFailure(failed(403, "unavailable"), now)).toEqual({
      status: "unavailable",
      reason: "http_403",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(bitgetHttpFailure(failed(401, "unavailable"), now).status).toBe("unavailable");
    expect(bitgetHttpFailure(failed(400, "invalid_response"), now).status).toBe("invalid_response");
    expect(
      bitgetHttpFailure(failed(400, "invalid_response", { body: { error_code: 80005 } }), now),
    ).toEqual({
      status: "no_route",
      reason: "code_80005",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      bitgetHttpFailure(failed(504, "timeout", { body: { error_code: 99999 } }), now).status,
    ).toBe("timeout");
    expect(
      bitgetHttpFailure(failed(502, "unavailable", { body: { error_code: 99999 } }), now).status,
    ).toBe("unavailable");
  });
});
