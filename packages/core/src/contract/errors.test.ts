import { describe, expect, it } from "vitest";
import { ApiError, ERRORS, type ErrorCode } from "../model/errors";
import { parseWire } from "./codec";
import {
  type AnyErrorCode,
  ClientError,
  type ClientErrorCode,
  ErrorBodySchema,
  errorCodeOf,
  publicMessage,
} from "./errors";

const CLIENT_CODES: readonly ClientErrorCode[] = [
  "invalid_request",
  "invalid_response",
  "unreachable",
];
const ALL: readonly AnyErrorCode[] = [...(Object.keys(ERRORS) as ErrorCode[]), ...CLIENT_CODES];

describe("publicMessage", () => {
  it("has one short, distinct line for every code in ERRORS and the client codes", () => {
    const lines = ALL.map(publicMessage);
    for (const line of lines) {
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(60);
      expect(line.endsWith(".")).toBe(true);
    }
    expect(new Set(lines).size).toBe(ALL.length);
  });

  it("says nothing was sent for every refusal on the order path", () => {
    for (const code of [
      "policy_refused",
      "simulation_failed",
      "simulation_unavailable",
      "signature_invalid",
      "message_mismatch",
      "order_expired",
      "invalid_request",
    ] as const) {
      expect(publicMessage(code).startsWith("Not sent:")).toBe(true);
    }
  });
});

describe("ErrorBodySchema", () => {
  it("parses every catalogue code, with and without detail", () => {
    for (const code of Object.keys(ERRORS)) {
      const body = { error: { code, message: "x" } };
      expect(parseWire(ErrorBodySchema, body)).toEqual({ ok: true, value: body });
    }
    const detailed = { error: { code: "rate_limited", message: "x", detail: { retryAfterS: 5 } } };
    expect(parseWire(ErrorBodySchema, detailed).ok).toBe(true);
  });

  it("matches what ApiError.toBody writes", () => {
    const error = new ApiError("no_offers", publicMessage("no_offers"), { providers: 3 });
    expect(parseWire(ErrorBodySchema, error.toBody())).toEqual({ ok: true, value: error.toBody() });
  });

  it.each<[string, unknown]>([
    ["an unknown code", { error: { code: "teapot", message: "x" } }],
    ["a client-only code", { error: { code: "invalid_response", message: "x" } }],
    ["nested detail", { error: { code: "internal", message: "x", detail: { a: { b: 1 } } } }],
    [
      "an explicit undefined detail",
      { error: { code: "internal", message: "x", detail: undefined } },
    ],
    ["a long message", { error: { code: "internal", message: "x".repeat(201) } }],
    ["no envelope", { code: "internal", message: "x" }],
  ])("refuses %s", (_name, body) => {
    expect(parseWire(ErrorBodySchema, body).ok).toBe(false);
  });
});

describe("ClientError and errorCodeOf", () => {
  it("carries a client-only code and its public line", () => {
    const error = new ClientError("invalid_response", 200);
    expect(error.message).toBe("Unreadable response.");
    expect(error.retryable).toBe(false);
    expect(new ClientError("unreachable", null).retryable).toBe(true);
  });

  it("reads the code of either error class and nothing else", () => {
    expect(errorCodeOf(new ApiError("quote_expired", "x"))).toBe("quote_expired");
    expect(errorCodeOf(new ClientError("unreachable", null))).toBe("unreachable");
    expect(errorCodeOf(new DOMException("aborted", "AbortError"))).toBeNull();
  });
});
