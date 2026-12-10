/**
 * The error envelope on the wire and one short public line per code. The server sends these
 * lines as `message`; the web shows them as is. Three codes exist only in the client: a
 * request it refused to send, a response it could not read, and a server it could not reach.
 */
import * as v from "valibot";
import { ApiError, type ErrorBody, type ErrorCode, type ErrorDetail } from "../model/errors";
import { text, type WireSchema } from "./primitives";
import { ErrorCodeSchema } from "./values";

export type ClientErrorCode = "invalid_request" | "invalid_response" | "unreachable";
export type AnyErrorCode = ErrorCode | ClientErrorCode;

/** A failure seen only by the client: nothing in the catalogue describes it. */
export class ClientError extends Error {
  override readonly name = "ClientError";
  readonly code: ClientErrorCode;
  /** The HTTP status, when a response arrived. */
  readonly status: number | null;

  constructor(code: ClientErrorCode, status: number | null) {
    super(publicMessage(code));
    this.code = code;
    this.status = status;
  }

  get retryable(): boolean {
    return this.code === "unreachable";
  }
}

const DetailSchema: WireSchema<ErrorDetail> = v.pipe(
  v.record(
    v.pipe(v.string(), v.maxLength(40)),
    v.union([text(200), v.pipe(v.number(), v.finite()), v.boolean(), v.null()]),
  ),
  v.check((detail) => Object.keys(detail).length <= 16, "too many detail fields"),
);

/** Every error response: `{"error": {"code", "message", "detail"?}}`. */
export const ErrorBodySchema: WireSchema<ErrorBody> = v.object({
  error: v.object({
    code: ErrorCodeSchema,
    message: text(200),
    detail: v.exactOptional(DetailSchema),
  }),
});

/** One line per code: names the step, and whether anything was sent when it matters. */
export function publicMessage(code: AnyErrorCode): string {
  switch (code) {
    case "bad_request":
      return "Invalid request.";
    case "not_found":
      return "Not found.";
    case "method_not_allowed":
      return "Method not allowed.";
    case "cross_site":
      return "Cross-site request refused.";
    case "unauthorized":
      return "Not authorized.";
    case "rate_limited":
      return "Too many requests. Try again shortly.";
    case "deadline_exceeded":
      return "Timed out.";
    case "no_offers":
      return "No provider has a route.";
    case "quote_expired":
      return "Quote expired.";
    case "offer_unavailable":
      return "Offer no longer available.";
    case "policy_refused":
      return "Not sent: the transaction failed our checks.";
    case "simulation_failed":
      return "Not sent: simulation refused the route.";
    case "simulation_unavailable":
      return "Not sent: simulation unavailable.";
    case "signature_invalid":
      return "Not sent: invalid signature.";
    case "message_mismatch":
      return "Not sent: the wallet changed the transaction.";
    case "order_state":
      return "Order already moved on.";
    case "order_expired":
      return "Not sent: order expired.";
    case "upstream_unavailable":
      return "Upstream service unavailable.";
    case "budget_exhausted":
      return "Data budget spent for now.";
    case "plan_error":
      return "CoinGecko plan error.";
    case "unavailable":
      return "Service unavailable.";
    case "internal":
      return "Internal error.";
    case "invalid_request":
      return "Not sent: invalid request.";
    case "invalid_response":
      return "Unreadable response.";
    case "unreachable":
      return "Server unreachable.";
  }
}

/** The code of an error the client threw, or null for anything else (an abort, a bug). */
export function errorCodeOf(error: unknown): AnyErrorCode | null {
  if (error instanceof ApiError || error instanceof ClientError) return error.code;
  return null;
}
