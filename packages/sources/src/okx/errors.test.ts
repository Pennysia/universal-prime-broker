import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { HttpAnswer } from "../http-source";
import { createPaceGate, MAX_BACKOFF_MS } from "../pace";
import { okxEnvelopeFailure, okxHttpFailure, statusForOkxCode } from "./errors";
import { OKX_PACE } from "./program";

type Failed = Extract<HttpAnswer, { ok: false }>;

const NOW = unixMs(1_700_000_000_000);

function failed(overrides: Partial<Failed>): Failed {
  return {
    ok: false,
    status: "invalid_response",
    startedAt: NOW,
    httpStatus: 400,
    body: null,
    retryAfterMs: null,
    headers: null,
    ...overrides,
  };
}

describe("statusForOkxCode", () => {
  it("maps no-route, rate-limit, auth, system, and bad-param codes", () => {
    for (const noRoute of ["82000", "82102", "82103", "82104", "82112"]) {
      expect(statusForOkxCode(noRoute)).toBe("no_route");
    }
    expect(statusForOkxCode("50011")).toBe("rate_limited");
    for (const auth of [
      "50101",
      "50102",
      "50103",
      "50104",
      "50105",
      "50106",
      "50107",
      "50111",
      "50112",
      "50113",
      "50114",
      "50119",
      "50120",
    ]) {
      expect(statusForOkxCode(auth)).toBe("unavailable");
    }
    expect(statusForOkxCode("50026")).toBe("unavailable");
    expect(statusForOkxCode("82001")).toBe("unavailable");
    expect(statusForOkxCode("50014")).toBe("invalid_response");
    expect(statusForOkxCode("51000")).toBe("invalid_response");
    expect(statusForOkxCode("82116")).toBe("invalid_response");
  });
});

describe("okxHttpFailure", () => {
  it("maps HTTP 429 with Retry-After and caps back-off at MAX_BACKOFF_MS", () => {
    const m1 = okxHttpFailure(
      failed({ status: "rate_limited", httpStatus: 429, retryAfterMs: 7_000 }),
      NOW,
    );
    expect(m1).toEqual({
      status: "rate_limited",
      reason: "http_429",
      rateLimited: true,
      retryAfterMs: 7_000,
    });

    const m2 = okxHttpFailure(
      failed({
        status: "rate_limited",
        httpStatus: 429,
        body: { code: "50011", msg: "Too many requests" },
        retryAfterMs: 999_000,
      }),
      NOW,
    );
    expect(m2).toEqual({
      status: "rate_limited",
      reason: "code_50011",
      rateLimited: true,
      retryAfterMs: MAX_BACKOFF_MS,
    });
  });

  it("maps auth failures (HTTP 401 and code 50103/50113) to unavailable", () => {
    expect(
      okxHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 401,
          body: { code: "50103", msg: "Request header OK-ACCESS-KEY can not be empty." },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_50103",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      okxHttpFailure(failed({ status: "unavailable", httpStatus: 403, body: null }), NOW).status,
    ).toBe("unavailable");
  });

  it("feeds Retry-After from 429 into the pace gate", async () => {
    const clock = fixedClock(NOW);
    const gate = createPaceGate(OKX_PACE, { clock, timers: null });
    const ac = new AbortController();

    expect(await gate.acquire(ac.signal, 0)).toBe("go");
    const mapped = okxHttpFailure(
      failed({
        status: "rate_limited",
        httpStatus: 429,
        headers: new Headers({ "retry-after": "5" }),
      }),
      clock.now(),
    );
    expect(mapped.rateLimited).toBe(true);
    expect(mapped.retryAfterMs).toBe(5_000);
    gate.rateLimited(mapped.retryAfterMs);

    clock.advance(4_999);
    expect(await gate.acquire(ac.signal, 0)).toBe("rate_limited");
    clock.advance(1);
    expect(await gate.acquire(ac.signal, 0)).toBe("go");
  });

  it("preserves timeout and 5xx/401/403 unavailable statuses even with uncatalogued OKX body codes", () => {
    expect(okxHttpFailure(failed({ status: "timeout", httpStatus: null }), NOW).status).toBe(
      "timeout",
    );
    expect(okxHttpFailure(failed({ status: "unavailable", httpStatus: 503 }), NOW).status).toBe(
      "unavailable",
    );
    expect(
      okxHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 500,
          body: {
            code: "82001",
            msg: "The commission service is not available during the upgrade",
          },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_82001",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      okxHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 403,
          body: { code: "50125", msg: "Restricted region" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_50125",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      okxHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 502,
          body: { code: "99999", msg: "Upstream gateway error" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_99999",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      okxHttpFailure(
        failed({
          status: "timeout",
          httpStatus: 504,
          body: { code: "50099", msg: "Gateway timeout" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "timeout",
      reason: "code_50099",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(
      okxHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 401,
          body: { code: "50102", msg: "Timestamp request expired" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      reason: "code_50102",
      rateLimited: false,
      retryAfterMs: null,
    });
  });
});

describe("okxEnvelopeFailure", () => {
  it("returns null on code 0 and maps logical HTTP 200 errors", () => {
    expect(okxEnvelopeFailure({ code: "0", data: [] }, null, NOW)).toBeNull();
    expect(okxEnvelopeFailure({ code: "82000", msg: "Insufficient liquidity" }, null, NOW)).toEqual(
      {
        status: "no_route",
        reason: "code_82000",
        rateLimited: false,
        retryAfterMs: null,
      },
    );
    expect(
      okxEnvelopeFailure({ code: "82102", msg: "Below minimum limit" }, null, NOW)?.status,
    ).toBe("no_route");
    expect(
      okxEnvelopeFailure({ code: "82103", msg: "Above maximum limit" }, null, NOW)?.status,
    ).toBe("no_route");
    expect(okxEnvelopeFailure({ code: "82001", msg: "Service upgrading" }, null, NOW)?.status).toBe(
      "unavailable",
    );
    expect(
      okxEnvelopeFailure(
        { code: "50011", msg: "Too many requests" },
        new Headers({ "retry-after": "3" }),
        NOW,
      ),
    ).toEqual({
      status: "rate_limited",
      reason: "code_50011",
      rateLimited: true,
      retryAfterMs: 3_000,
    });
    expect(okxEnvelopeFailure({ code: "50113", msg: "Invalid sign" }, null, NOW)?.status).toBe(
      "unavailable",
    );
    expect(okxEnvelopeFailure({ msg: "no code" }, null, NOW)).toEqual({
      status: "invalid_response",
      reason: "missing_code",
      rateLimited: false,
      retryAfterMs: null,
    });
    expect(okxEnvelopeFailure("not-an-object", null, NOW)?.status).toBe("invalid_response");
  });
});
