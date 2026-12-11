import type { AnyErrorCode } from "@upb/core/contract/errors";
import { ERRORS } from "@upb/core/model/errors";
import { describe, expect, expectTypeOf, it } from "vitest";
import { type ErrorStep, errorCopy, errorLine } from "./errors";

const CLIENT_CODES = ["invalid_request", "invalid_response", "unreachable"] as const;
const ALL: AnyErrorCode[] = [...(Object.keys(ERRORS) as (keyof typeof ERRORS)[]), ...CLIENT_CODES];

describe("errorLine", () => {
  it("covers every code (a missing case fails the type check)", () => {
    expectTypeOf(errorLine).parameter(0).toEqualTypeOf<AnyErrorCode>();
    expectTypeOf(errorLine).returns.toEqualTypeOf<string>();
    for (const code of ALL) {
      const line = errorLine(code);
      expect(line, code).toMatch(/^[a-z].{2,60}\.$/);
    }
  });
});

describe("errorCopy", () => {
  it.each<[AnyErrorCode, ErrorStep, string, string]>([
    ["not_found", "read", "Not found.", "n/a"],
    ["budget_exhausted", "read", "Data budget spent for now.", "n/a"],
    ["plan_error", "read", "The CoinGecko key or plan was refused.", "n/a"],
    ["unreachable", "read", "Server unreachable.", "n/a"],
    ["policy_refused", "build", "Not sent: the transaction failed our checks.", "no"],
    ["simulation_failed", "build", "Not sent: simulation refused the route.", "no"],
    ["unreachable", "build", "Not sent: server unreachable.", "no"],
    ["message_mismatch", "submit", "Not sent: the wallet changed the transaction.", "no"],
    ["order_expired", "submit", "Not sent: order expired.", "no"],
    ["deadline_exceeded", "submit", "Unknown if sent: timed out.", "unknown"],
    [
      "upstream_unavailable",
      "submit",
      "Unknown if sent: an upstream service is unavailable.",
      "unknown",
    ],
    ["unavailable", "submit", "Unknown if sent: service unavailable.", "unknown"],
    ["unreachable", "submit", "Unknown if sent: server unreachable.", "unknown"],
    ["order_state", "submit", "Unknown if sent: order already moved on.", "unknown"],
  ])("%s at %s: %s", (code, step, line, sent) => {
    expect(errorCopy(code, step)).toMatchObject({ line, sent });
  });

  it("is one line for every code and step, and never retries a submit it cannot account for", () => {
    for (const code of ALL) {
      for (const step of ["read", "build", "submit"] as const) {
        const copy = errorCopy(code, step);
        expect(copy.line).not.toContain("\n");
        expect(copy.line.length).toBeLessThanOrEqual(70);
        if (copy.sent === "unknown") expect(copy.retryable).toBe(false);
      }
    }
  });

  it("retries what the catalogue marks retryable, plus an unreachable server", () => {
    expect(errorCopy("rate_limited", "read").retryable).toBe(true);
    expect(errorCopy("plan_error", "read").retryable).toBe(false);
    expect(errorCopy("unreachable", "read").retryable).toBe(true);
    expect(errorCopy("invalid_response", "read").retryable).toBe(false);
  });
});
