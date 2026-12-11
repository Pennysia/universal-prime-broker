/**
 * Binance Wallet Web3 Trading API HTTP and JSON envelope error mapping (binance/NOTES.md).
 * Maps non-200 HTTP responses and non-zero `{ code: number, msg }` envelopes to ProviderStatus,
 * feeding HTTP 429 / code 42900 `Retry-After` headers (capped at `MAX_BACKOFF_MS`) into the
 * provider's pace gate.
 */
import { type HttpAnswer, type ProviderFailure, parseRetryAfter } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

type FailedHttp = Extract<HttpAnswer, { ok: false }>;

const NO_ROUTE_CODES = new Set([40421, 40441, 40461, 40463]);
const AUTH_AND_REGION_CODES = new Set([40101, 40102, 40103, 40104, 40301, 40302]);
const UNAVAILABLE_CODES = new Set([40401, 50000, 50001]);

export interface BinanceErrorMapping {
  readonly status: ProviderFailure;
  readonly reason: string;
  readonly rateLimited: boolean;
  readonly retryAfterMs: number | null;
}

function codeOf(body: unknown): number | null {
  const code = asRecord(body)?.["code"];
  return typeof code === "number" && Number.isSafeInteger(code) ? code : null;
}

function capBackOff(ms: number | null): number | null {
  if (ms === null || ms <= 0) return null;
  return Math.min(ms, MAX_BACKOFF_MS);
}

/** Maps a non-zero Binance numeric error code to a ProviderFailure status. */
export function statusForBinanceCode(code: number): ProviderFailure {
  if (code === 42900) return "rate_limited";
  if (NO_ROUTE_CODES.has(code)) return "no_route";
  if (AUTH_AND_REGION_CODES.has(code) || UNAVAILABLE_CODES.has(code)) return "unavailable";
  return "invalid_response";
}

/** Maps a non-200 HTTP answer from `providerCall` (plus any parsed Binance error body). */
export function binanceHttpFailure(answer: FailedHttp, now: number): BinanceErrorMapping {
  const code = codeOf(answer.body);
  const retryAfter = capBackOff(
    answer.retryAfterMs ?? parseRetryAfter(answer.headers?.get("retry-after") ?? null, now),
  );
  if (answer.httpStatus === 429 || code === 42900) {
    return {
      status: "rate_limited",
      reason: code === null ? "http_429" : `code_${code}`,
      rateLimited: true,
      retryAfterMs: retryAfter,
    };
  }
  if (code !== null && code !== 0) {
    const mapped = statusForBinanceCode(code);
    return {
      // Preserve HTTP 401/403/5xx ("unavailable") and 408/504 ("timeout") for uncatalogued codes.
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
 * Checks an HTTP 200 JSON body for a non-zero Binance envelope code.
 * Returns null when `code === 0`.
 */
export function binanceEnvelopeFailure(
  json: unknown,
  headers: Headers | null,
  now: number,
): BinanceErrorMapping | null {
  const body = asRecord(json);
  if (body === null) {
    return {
      status: "invalid_response",
      reason: "not_an_object",
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  const code = codeOf(body);
  if (code === 0) return null;
  if (code === null) {
    return {
      status: "invalid_response",
      reason: "missing_code",
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  const rateLimited = code === 42900;
  const retryAfterMs = rateLimited
    ? capBackOff(parseRetryAfter(headers?.get("retry-after") ?? null, now))
    : null;
  return {
    status: statusForBinanceCode(code),
    reason: `code_${code}`,
    rateLimited,
    retryAfterMs,
  };
}
