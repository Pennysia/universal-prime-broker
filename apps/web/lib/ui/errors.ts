/**
 * One line of copy per error code, and whether anything was sent. The step decides the second
 * part: a read (quote, report, meta) never sends anything, a build never sends, and a submit
 * either refused before sending or cannot tell.
 */
import type { AnyErrorCode } from "@upb/core/contract/errors";
import { ERRORS } from "@upb/core/model/errors";

export type ErrorStep = "read" | "build" | "submit";

/** "no": nothing left this app; "unknown": a transaction may have been sent; "n/a": a read. */
export type Sent = "no" | "unknown" | "n/a";

export interface ErrorCopy {
  line: string;
  sent: Sent;
  retryable: boolean;
}

/** What went wrong, as a short fragment (the "Not sent:" prefix is added by errorCopy). */
export function errorLine(code: AnyErrorCode): string {
  switch (code) {
    case "bad_request":
      return "invalid request.";
    case "not_found":
      return "not found.";
    case "method_not_allowed":
      return "method not allowed.";
    case "cross_site":
      return "cross-site request refused.";
    case "unauthorized":
      return "not authorized.";
    case "rate_limited":
      return "too many requests; try again shortly.";
    case "deadline_exceeded":
      return "timed out.";
    case "no_offers":
      return "no provider has a route.";
    case "quote_expired":
      return "quote expired.";
    case "offer_unavailable":
      return "offer no longer available.";
    case "policy_refused":
      return "the transaction failed our checks.";
    case "simulation_failed":
      return "simulation refused the route.";
    case "simulation_unavailable":
      return "simulation unavailable.";
    case "signature_invalid":
      return "invalid signature.";
    case "message_mismatch":
      return "the wallet changed the transaction.";
    case "order_state":
      return "order already moved on.";
    case "order_expired":
      return "order expired.";
    case "upstream_unavailable":
      return "an upstream service is unavailable.";
    case "budget_exhausted":
      return "data budget spent for now.";
    case "plan_error":
      return "the CoinGecko key or plan was refused.";
    case "unavailable":
      return "service unavailable.";
    case "internal":
      return "internal error.";
    case "invalid_request":
      return "invalid request.";
    case "invalid_response":
      return "unreadable response.";
    case "unreachable":
      return "server unreachable.";
  }
}

/** At submit, these answers come after the server may have sent the transaction. */
function submitOutcomeUnknown(code: AnyErrorCode): boolean {
  switch (code) {
    case "deadline_exceeded":
    case "upstream_unavailable":
    case "unavailable":
    case "internal":
    case "invalid_response":
    case "unreachable":
    case "order_state":
      return true;
    default:
      return false;
  }
}

export function isRetryable(code: AnyErrorCode): boolean {
  switch (code) {
    case "unreachable":
      return true;
    case "invalid_request":
    case "invalid_response":
      return false;
    default:
      return ERRORS[code].retryable;
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function errorCopy(code: AnyErrorCode, step: ErrorStep): ErrorCopy {
  const fragment = errorLine(code);
  const retryable = isRetryable(code);
  if (step === "read") return { line: capital(fragment), sent: "n/a", retryable };
  if (step === "submit" && submitOutcomeUnknown(code)) {
    return { line: `Unknown if sent: ${fragment}`, sent: "unknown", retryable: false };
  }
  return { line: `Not sent: ${fragment}`, sent: "no", retryable };
}
