/**
 * OKX DEX v6 HTTP and JSON envelope error mapping (okx/NOTES.md).
 * OKX reports logical errors inside `{ code: "<digits>", msg }` even on HTTP 200 (notably
 * 82000 insufficient liquidity and occasionally 50011 rate limit). Both HTTP 429 and code
 * 50011 trigger pace-gate back-off using Retry-After capped at MAX_BACKOFF_MS.
 */
import { type HttpAnswer, type ProviderFailure, parseRetryAfter } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

type FailedHttp = Extract<HttpAnswer, { ok: false }>;

const NO_ROUTE_CODES = new Set(["82000", "82102", "82103", "82104", "82112"]);
const AUTH_CODES = new Set([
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
]);
const UNAVAILABLE_CODES = new Set(["50026", "82001"]);

export interface OkxErrorMapping {
  readonly status: ProviderFailure;
  readonly reason: string;
  readonly rateLimited: boolean;
  readonly retryAfterMs: number | null;
}

function codeOf(body: unknown): string | null {
  const code = asRecord(body)?.["code"];
  return typeof code === "string" && /^\d{1,8}$/.test(code) ? code : null;
}

function capBackOff(ms: number | null): number | null {
  if (ms === null || ms <= 0) return null;
  return Math.min(ms, MAX_BACKOFF_MS);
}

/** Maps a non-zero OKX envelope code string to a ProviderFailure status. */
export function statusForOkxCode(code: string): ProviderFailure {
  if (code === "50011") return "rate_limited";
  if (NO_ROUTE_CODES.has(code)) return "no_route";
  if (AUTH_CODES.has(code) || UNAVAILABLE_CODES.has(code)) return "unavailable";
  return "invalid_response";
}

/** Maps a non-200 HTTP answer from `providerCall` (plus any parsed OKX error body). */
export function okxHttpFailure(answer: FailedHttp, now: number): OkxErrorMapping {
  const code = codeOf(answer.body);
  const retryAfter = capBackOff(
    answer.retryAfterMs ?? parseRetryAfter(answer.headers?.get("retry-after") ?? null, now),
  );
  if (answer.httpStatus === 429 || code === "50011") {
    return {
      status: "rate_limited",
      reason: code === null ? "http_429" : `code_${code}`,
      rateLimited: true,
      retryAfterMs: retryAfter,
    };
  }
  if (code !== null && code !== "0") {
    const mapped = statusForOkxCode(code);
    return {
      // Preserve HTTP 401/403/5xx ("unavailable") and 408/504 ("timeout") when a body code is uncatalogued.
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
 * Checks an HTTP 200 JSON body for a non-zero OKX envelope code.
 * Returns null when `code === "0"`.
 */
export function okxEnvelopeFailure(
  json: unknown,
  headers: Headers | null,
  now: number,
): OkxErrorMapping | null {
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
  if (code === "0") return null;
  if (code === null) {
    return {
      status: "invalid_response",
      reason: "missing_code",
      rateLimited: false,
      retryAfterMs: null,
    };
  }
  const rateLimited = code === "50011";
  const retryAfterMs = rateLimited
    ? capBackOff(parseRetryAfter(headers?.get("retry-after") ?? null, now))
    : null;
  return {
    status: statusForOkxCode(code),
    reason: `code_${code}`,
    rateLimited,
    retryAfterMs,
  };
}
