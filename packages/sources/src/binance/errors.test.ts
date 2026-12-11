import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { HttpAnswer } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { binanceEnvelopeFailure, binanceHttpFailure, statusForBinanceCode } from "./errors";
import { BINANCE_PACE } from "./program";

type FailedHttp = Extract<HttpAnswer, { ok: false }>;

const NOW = 1_700_000_000_000;

function failed(overrides: Partial<FailedHttp>): FailedHttp {
  return {
    ok: false,
    status: "invalid_response",
    startedAt: unixMs(NOW),
    httpStatus: 400,
    body: null,
    retryAfterMs: null,
    headers: null,
    ...overrides,
  };
}

describe("Binance error mapping", () => {
  it("maps documented no-route, auth/region, expired-quote, and rate-limit codes", () => {
    for (const code of [40421, 40441, 40461, 40463]) {
      expect(statusForBinanceCode(code)).toBe("no_route");
    }
    for (const code of [40101, 40102, 40103, 40104, 40301, 40302, 40401, 50000, 50001]) {
      expect(statusForBinanceCode(code)).toBe("unavailable");
    }
    expect(statusForBinanceCode(42900)).toBe("rate_limited");
    expect(statusForBinanceCode(40001)).toBe("invalid_response");
  });

  it("maps HTTP 429 and Retry-After (seconds and HTTP date, capped at MAX_BACKOFF_MS) into the pace gate", async () => {
    const clock = fixedClock(NOW);
    const gate = createPaceGate(BINANCE_PACE, { clock, timers: null });

    const mapped = binanceHttpFailure(
      failed({
        status: "rate_limited",
        httpStatus: 429,
        body: { code: 42900, msg: "Too many requests" },
        retryAfterMs: 15_000,
      }),
      NOW,
    );
    expect(mapped).toEqual({
      status: "rate_limited",
      reason: "code_42900",
      rateLimited: true,
      retryAfterMs: 15_000,
    });

    // Feed Retry-After into the pace gate: calls within 15 s are rate_limited without hitting network.
    gate.rateLimited(mapped.retryAfterMs);
    expect(await gate.acquire(new AbortController().signal, 1_000)).toBe("rate_limited");
    clock.advance(14_999);
    expect(await gate.acquire(new AbortController().signal, 1_000)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(new AbortController().signal, 1_000)).toBe("go");

    // Overlong Retry-After is capped at MAX_BACKOFF_MS.
    const capped = binanceHttpFailure(
      failed({
        status: "rate_limited",
        httpStatus: 429,
        headers: new Headers({ "retry-after": "9999" }),
      }),
      NOW,
    );
    expect(capped.retryAfterMs).toBe(MAX_BACKOFF_MS);
  });

  it("maps HTTP 401/403 auth failures (matching the live 40101 probe), 5xx, and timeouts", () => {
    expect(
      binanceHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 401,
          body: { timestamp: 1796987980952, msg: "API Key is required", data: "", code: 40101 },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_40101",
      rateLimited: false,
      retryAfterMs: null,
    });

    expect(
      binanceHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 403,
          body: { code: 40301, msg: "Service not available in your region" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_40301",
      rateLimited: false,
      retryAfterMs: null,
    });

    // Uncatalogued body code on HTTP 502/504 preserves unavailable/timeout.
    expect(
      binanceHttpFailure(
        failed({ status: "unavailable", httpStatus: 502, body: { code: 99999 } }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_99999",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      binanceHttpFailure(failed({ status: "timeout", httpStatus: 504, body: null }), NOW),
    ).toEqual({
      status: "timeout",
      reason: "http_504",
      rateLimited: false,
      retryAfterMs: null,
    });
  });

  it("maps HTTP 200 envelope errors (no route, 42900 with Retry-After, quote expired, bad shapes)", () => {
    expect(binanceEnvelopeFailure({ code: 0, data: [] }, null, NOW)).toBeNull();

    expect(
      binanceEnvelopeFailure({ code: 40421, msg: "Insufficient liquidity" }, null, NOW),
    ).toEqual({
      status: "no_route",
      reason: "code_40421",
      rateLimited: false,
      retryAfterMs: null,
    });

    expect(
      binanceEnvelopeFailure(
        { code: 42900, msg: "rate limit" },
        new Headers({ "retry-after": "8" }),
        NOW,
      ),
    ).toEqual({
      status: "rate_limited",
      reason: "code_42900",
      rateLimited: true,
      retryAfterMs: 8_000,
    });

    expect(binanceEnvelopeFailure({ code: 40401, msg: "quote expired" }, null, NOW)).toEqual({
      status: "unavailable",
      reason: "code_40401",
      rateLimited: false,
      retryAfterMs: null,
    });

    for (const code of [50000, 50001]) {
      expect(binanceEnvelopeFailure({ code, msg: "server error" }, null, NOW)).toEqual({
        status: "unavailable",
        reason: `code_${code}`,
        rateLimited: false,
        retryAfterMs: null,
      });
      expect(
        binanceHttpFailure(failed({ httpStatus: 400, body: { code, msg: "server error" } }), NOW),
      ).toEqual({
        status: "unavailable",
        reason: `code_${code}`,
        rateLimited: false,
        retryAfterMs: null,
      });
    }

    // Bad responses: non-object, string "0", missing code.
    expect(binanceEnvelopeFailure("oops", null, NOW)).toEqual({
      status: "invalid_response",
      reason: "not_an_object",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(binanceEnvelopeFailure({ code: "0", data: [] }, null, NOW)).toEqual({
      status: "invalid_response",
      reason: "missing_code",
      rateLimited: false,
      retryAfterMs: null,
    });
  });
});
