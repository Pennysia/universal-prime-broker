import { describe, expect, it } from "vitest";
import { ApiError, ERRORS, type ErrorCode, isErrorCode } from "./errors";

// Design 2.7, copied by hand so a change to the catalogue is a deliberate change here too.
const TABLE: Record<ErrorCode, [number, boolean]> = {
  bad_request: [400, false],
  not_found: [404, false],
  method_not_allowed: [405, false],
  cross_site: [403, false],
  unauthorized: [401, false],
  rate_limited: [429, true],
  deadline_exceeded: [504, true],
  no_offers: [422, true],
  quote_expired: [409, true],
  offer_unavailable: [409, true],
  policy_refused: [422, false],
  simulation_failed: [422, false],
  simulation_unavailable: [503, true],
  signature_invalid: [400, false],
  message_mismatch: [400, false],
  order_state: [409, false],
  order_expired: [410, false],
  upstream_unavailable: [502, true],
  budget_exhausted: [503, true],
  plan_error: [503, false],
  unavailable: [503, true],
  internal: [500, false],
};

describe("error catalogue", () => {
  it("matches the design table exactly", () => {
    expect(Object.keys(ERRORS).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [code, [status, retryable]] of Object.entries(TABLE)) {
      expect(ERRORS[code as ErrorCode]).toEqual({ status, retryable });
    }
  });

  it("uses only client and server error statuses", () => {
    for (const { status } of Object.values(ERRORS)) {
      expect(status >= 400 && status < 600).toBe(true);
    }
  });

  it("builds the wire body with and without detail", () => {
    const plain = new ApiError("quote_expired", "Quote expired.");
    expect(plain.status).toBe(409);
    expect(plain.retryable).toBe(true);
    expect(plain.toBody()).toEqual({ error: { code: "quote_expired", message: "Quote expired." } });
    const detailed = new ApiError("bad_request", "Bad amount.", { field: "amount" });
    expect(detailed.toBody().error.detail).toEqual({ field: "amount" });
    expect(detailed).toBeInstanceOf(Error);
  });

  it("recognises only catalogue codes", () => {
    expect(isErrorCode("plan_error")).toBe(true);
    expect(isErrorCode("toString")).toBe(false);
    expect(isErrorCode("teapot")).toBe(false);
  });
});
