/**
 * Bitget Wallet HTTP and JSON envelope error mapping (bitget/NOTES.md).
 * Bitget reports logical errors inside `{ status: 1, error_code: <number>, msg }` on HTTP 200
 * (and occasionally on non-200 HTTP bodies), while HTTP 403 signals auth/whitelist/signature
 * failure and HTTP 429 signals rate limiting (with `Retry-After` capped at MAX_BACKOFF_MS and
 * passed to the pace gate).
 */
import { isUnsafeInteger } from "@upb/solana/json";
import { type HttpAnswer, type ProviderFailure, parseRetryAfter } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

type FailedHttp = Extract<HttpAnswer, { ok: false }>;

/** Documented no-route error codes (amount bounds, liquidity, unknown token, quote/risk/RWA). */
const NO_ROUTE_CODES = new Set([
  80002, 80003, 80005, 80009, 80010, 80012, 80013, 80020, 80022, 80023, 80024,
]);

/** Documented unavailable / auth / partner / balance pre-check error codes. */
const UNAVAILABLE_CODES = new Set([80000, 80001, 80007, 80016, 80019]);

export interface BitgetErrorMapping {
  readonly status: ProviderFailure;
  readonly reason: string;
  readonly rateLimited: boolean;
  readonly retryAfterMs: number | null;
}

function errorCodeOf(body: unknown): number | null {
  const value = asRecord(body)?.["error_code"];
  if (isUnsafeInteger(value)) return null;
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function capBackOff(ms: number | null): number | null {
  if (ms === null || ms <= 0) return null;
  return Math.min(ms, MAX_BACKOFF_MS);
}

/** Maps a non-zero Bitget `error_code` integer to a ProviderFailure status. */
export function statusForBitgetCode(code: number): ProviderFailure {
  if (NO_ROUTE_CODES.has(code)) return "no_route";
  if (UNAVAILABLE_CODES.has(code)) return "unavailable";
  return "invalid_response";
}

/** Maps a non-200 HTTP answer from `providerCall` (plus any parsed Bitget JSON error body). */
export function bitgetHttpFailure(answer: FailedHttp, now: number): BitgetErrorMapping {
  const code = errorCodeOf(answer.body);
  if (answer.httpStatus === 429) {
    const retryAfterMs = capBackOff(
      answer.retryAfterMs ?? parseRetryAfter(answer.headers?.get("retry-after") ?? null, now),
    );
    return {
      status: "rate_limited",
      reason: code === null ? "http_429" : `code_${code}`,
      rateLimited: true,
      retryAfterMs,
    };
  }
  if (answer.httpStatus === 401 || answer.httpStatus === 403) {
    return {
      status: "unavailable",
      reason: code === null ? `http_${answer.httpStatus}` : `code_${code}`,
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  if (code !== null && code !== 0) {
    const mapped = statusForBitgetCode(code);
    return {
      // Preserve HTTP 408/504 ("timeout") and 5xx ("unavailable") when an error_code is uncatalogued.
      status: mapped === "invalid_response" ? answer.status : mapped,
      reason: `code_${code}`,
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  return {
    status: answer.status,
    reason: answer.httpStatus === null ? answer.status : `http_${answer.httpStatus}`,
    rateLimited: false,
    retryAfterMs: null,
  };
}

/**
 * Checks an HTTP 200 JSON body for a Bitget envelope error (`status !== 0` or non-zero `error_code`).
 * Returns null when `status === 0` and `error_code` is absent/null/0.
 */
export function bitgetEnvelopeFailure(json: unknown): BitgetErrorMapping | null {
  const body = asRecord(json);
  if (body === null) {
    return {
      status: "invalid_response",
      reason: "not_an_object",
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  const status = body["status"];
  const code = errorCodeOf(body);
  const rawCode = body["error_code"];
  const hasCode = rawCode !== undefined && rawCode !== null;

  if (status === 0 && (!hasCode || code === 0)) return null;
  if (typeof status !== "number" || !Number.isSafeInteger(status)) {
    return {
      status: "invalid_response",
      reason: "missing_status",
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  if (code === null || code === 0) {
    return {
      status: "invalid_response",
      reason: `status_${status}`,
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  return {
    status: statusForBitgetCode(code),
    reason: `code_${code}`,
    rateLimited: false,
    retryAfterMs: null,
  };
}
