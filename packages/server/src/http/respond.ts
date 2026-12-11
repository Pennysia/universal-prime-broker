/**
 * Every response the API sends goes through here: JSON with security headers, the route's
 * Cache-Control, and one error envelope whose message comes from the catalogue below. The
 * message an ApiError was thrown with (which may quote a provider) never reaches the client.
 */
import { ApiError, ERRORS, type ErrorCode, type ErrorDetail } from "@upb/core/model/errors";

/** Anything `new Headers()` accepts (no DOM lib in the server). */
export type HeaderInit = ConstructorParameters<typeof Headers>[0];

export type CachePolicy = "no-store" | { maxAgeS: number; swrS: number };

/** One short, professional line per error code; the web maps codes, not these strings. */
export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  bad_request: "The request is not valid.",
  not_found: "Not found.",
  method_not_allowed: "Method not allowed.",
  cross_site: "Cross-site requests are not accepted.",
  unauthorized: "Not authorized.",
  rate_limited: "Too many requests. Try again shortly.",
  deadline_exceeded: "The request took too long.",
  no_offers: "No offers are available for this order.",
  quote_expired: "The quote has expired.",
  offer_unavailable: "This offer is no longer available.",
  policy_refused: "The transaction did not pass our checks.",
  simulation_failed: "The transaction would not succeed.",
  simulation_unavailable: "The transaction could not be simulated right now.",
  signature_invalid: "The signature is not valid.",
  message_mismatch: "The signed transaction differs from the one we built.",
  order_state: "The order cannot do that in its current state.",
  order_expired: "The order has expired.",
  upstream_unavailable: "An upstream service is unavailable.",
  budget_exhausted: "The data budget is spent for now. Try again shortly.",
  plan_error: "The CoinGecko plan could not be confirmed.",
  unavailable: "The service is not available right now.",
  internal: "Something went wrong.",
};

/** The API serves JSON only: nothing in a response may load, frame or sniff anything. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
};

/** Sent on every response in production so browsers stick to HTTPS. */
export const HSTS_HEADER = "max-age=31536000; includeSubDomains";

/** Longest detail string we pass through; anything longer is cut, never echoed whole. */
export const MAX_DETAIL_CHARS = 160;

export function cacheControl(cache: CachePolicy): string {
  if (cache === "no-store") return "no-store";
  const maxAge = Math.max(0, Math.floor(cache.maxAgeS));
  const swr = Math.max(0, Math.floor(cache.swrS));
  return swr > 0
    ? `public, max-age=${maxAge}, stale-while-revalidate=${swr}`
    : `public, max-age=${maxAge}`;
}

/** Adds the security headers a response lacks (a handler's own Response keeps its values). */
export function withSecurityHeaders(headers: Headers, options?: { production?: boolean }): Headers {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if (options?.production === true && !headers.has("strict-transport-security")) {
    headers.set("strict-transport-security", HSTS_HEADER);
  }
  return headers;
}

/** Wire amounts are decimal strings: a bigint is encoded as one, never as a float. */
function encode(body: unknown): string {
  return JSON.stringify(body, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
}

export function json(
  body: unknown,
  status = 200,
  cache: CachePolicy = "no-store",
  extra?: HeaderInit,
): Response {
  const headers = new Headers(extra);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", cacheControl(cache));
  return new Response(encode(body), { status, headers: withSecurityHeaders(headers) });
}

function safeDetail(detail: ErrorDetail | undefined): ErrorDetail | undefined {
  if (detail === undefined) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(detail)) {
    out[key] =
      typeof value === "string" && value.length > MAX_DETAIL_CHARS
        ? `${value.slice(0, MAX_DETAIL_CHARS)}…`
        : value;
  }
  return out;
}

const RESPONSE_ERROR_CODES = new WeakMap<Response, ErrorCode>();

/** The error code of a response built by error() or errorOf(), or null for non-errors. */
export function errorCodeOf(response: Response): ErrorCode | null {
  return RESPONSE_ERROR_CODES.get(response) ?? null;
}

/** The error envelope: `{error: {code, message, detail?}}`, always no-store. */
export function error(err: ApiError, extra?: HeaderInit): Response {
  const detail = safeDetail(err.detail);
  const body = {
    error:
      detail === undefined
        ? { code: err.code, message: ERROR_MESSAGES[err.code] }
        : { code: err.code, message: ERROR_MESSAGES[err.code], detail },
  };
  const response = json(body, ERRORS[err.code].status, "no-store", extra);
  RESPONSE_ERROR_CODES.set(response, err.code);
  return response;
}

/** Shorthand for an error response from a code. */
export function errorOf(code: ErrorCode, detail?: ErrorDetail, extra?: HeaderInit): Response {
  return error(new ApiError(code, ERROR_MESSAGES[code], detail), extra);
}
