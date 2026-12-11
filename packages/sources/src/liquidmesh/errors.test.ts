import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import type { HttpAnswer } from "../http-source";
import { liquidMeshEnvelopeFailure, liquidMeshHttpFailure } from "./errors";

const NOW = unixMs(1_797_000_000_000);

function failed(
  overrides: Partial<Extract<HttpAnswer, { ok: false }>> = {},
): Extract<HttpAnswer, { ok: false }> {
  return {
    ok: false,
    status: "invalid_response",
    startedAt: NOW,
    httpStatus: 400,
    body: null,
    retryAfterMs: null,
    headers: new Headers(),
    ...overrides,
  };
}

describe("liquidMeshHttpFailure", () => {
  it("maps HTTP 429 and code 40001 to rate_limited with Retry-After for the pace gate", () => {
    expect(
      liquidMeshHttpFailure(
        failed({
          status: "rate_limited",
          httpStatus: 429,
          retryAfterMs: 5_000,
          headers: new Headers({ "retry-after": "5" }),
        }),
        NOW,
      ),
    ).toEqual({
      status: "rate_limited",
      rateLimited: true,
      retryAfterMs: 5_000,
      reason: "http_429",
    });

    expect(
      liquidMeshHttpFailure(
        failed({
          httpStatus: 400,
          body: { code: 40001, msg: "Rate Limited" },
          headers: new Headers({ "retry-after": "3" }),
        }),
        NOW,
      ),
    ).toEqual({
      status: "rate_limited",
      rateLimited: true,
      retryAfterMs: 3_000,
      reason: "code_40001",
    });
  });

  it("maps no-route, liquidity, security-rejected (42000), and bStock (42107) codes to no_route", () => {
    for (const [httpStatus, code] of [
      [400, 20001],
      [400, 40102],
      [400, 40103],
      [400, 40104],
      [400, 40105],
      [400, 40106],
      [400, 41106],
      [400, 42000],
      [403, 42107],
    ] as const) {
      const mapped = liquidMeshHttpFailure(failed({ httpStatus, body: { code, msg: "x" } }), NOW);
      expect(mapped.status, `code ${code}`).toBe("no_route");
      expect(mapped.rateLimited).toBe(false);
    }
  });

  it("maps auth failures (401/403, 42103, 42104), IP restriction (42106), and 5xx to unavailable", () => {
    // Live unauthenticated probe shape: HTTP 401 + code 42103
    expect(
      liquidMeshHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 401,
          body: { code: 42103, msg: "Unauthorized, invalid LM-API-KEY" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      rateLimited: false,
      retryAfterMs: null,
      reason: "invalid_api_key",
    });

    expect(
      liquidMeshHttpFailure(
        failed({
          status: "unavailable",
          httpStatus: 403,
          body: { code: 42106, msg: "IP restricted by compliance check" },
        }),
        NOW,
      ),
    ).toEqual({
      status: "unavailable",
      rateLimited: false,
      retryAfterMs: null,
      reason: "ip_restricted",
    });

    for (const code of [42104, 41107, 41108, 50001, 51002, 51110, 51111]) {
      const mapped = liquidMeshHttpFailure(failed({ httpStatus: 400, body: { code } }), NOW);
      expect(mapped.status, `code ${code}`).toBe("unavailable");
    }

    expect(
      liquidMeshHttpFailure(failed({ status: "unavailable", httpStatus: 502, body: null }), NOW)
        .status,
    ).toBe("unavailable");
  });

  it("maps invalid input (40101), unknown codes, and transport timeouts accurately", () => {
    expect(
      liquidMeshHttpFailure(failed({ httpStatus: 400, body: { code: 40101, msg: "bad" } }), NOW),
    ).toEqual({
      status: "invalid_response",
      rateLimited: false,
      retryAfterMs: null,
      reason: "code_40101",
    });

    expect(
      liquidMeshHttpFailure(failed({ status: "timeout", httpStatus: null, body: null }), NOW),
    ).toEqual({
      status: "timeout",
      rateLimited: false,
      retryAfterMs: null,
      reason: "http_transport",
    });
  });
});

describe("liquidMeshEnvelopeFailure", () => {
  it("returns null on code 0 and maps HTTP 200 error envelopes", () => {
    expect(liquidMeshEnvelopeFailure({ code: 0, data: {} }, new Headers(), NOW)).toBeNull();

    expect(
      liquidMeshEnvelopeFailure({ code: 20001, msg: "path not found" }, new Headers(), NOW),
    ).toEqual({ status: "no_route", rateLimited: false, retryAfterMs: null, reason: "code_20001" });

    expect(
      liquidMeshEnvelopeFailure(
        { code: 40001, msg: "rate limited" },
        new Headers({ "retry-after": "7" }),
        NOW,
      ),
    ).toEqual({
      status: "rate_limited",
      rateLimited: true,
      retryAfterMs: 7_000,
      reason: "code_40001",
    });

    expect(liquidMeshEnvelopeFailure("not-an-object", new Headers(), NOW)?.status).toBe(
      "invalid_response",
    );
    expect(liquidMeshEnvelopeFailure({ code: "0" }, new Headers(), NOW)?.status).toBe(
      "invalid_response",
    );
  });
});
