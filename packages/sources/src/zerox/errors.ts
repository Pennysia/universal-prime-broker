/**
 * 0x Solana Swap API HTTP failures → `ProviderStatus` (zerox/NOTES.md).
 * OpenAPI documents 400 and 500 JSON `{code, error, zid?}` without enumerating codes, and Kong
 * answers 401 `{"message":"No API key found in request"}` when auth fails. We map clear
 * no-route / no-liquidity / insufficient-liquidity 400/422 responses to `no_route`, auth failures
 * (401/403) and 5xx to `unavailable`, 429 to `rate_limited` with Retry-After / x-ratelimit-reset
 * back-off fed into the pace gate, and unknown 4xx / bad bodies to `invalid_response` (fail closed).
 */
import type { HttpAnswer, ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

export type ZeroxHttpFailure = Extract<HttpAnswer, { ok: false }>;

const NO_ROUTE = /no[_ -]?route|no[_ -]?liquidity|insufficient[_ -]?liquidity/i;

function errorFields(body: unknown): string {
  const record = asRecord(body);
  if (record === null) return "";
  const parts: string[] = [];
  if (typeof record["code"] === "string") parts.push(record["code"]);
  if (typeof record["error"] === "string") parts.push(record["error"]);
  return parts.join(" ");
}

export function zeroxFailure(answer: ZeroxHttpFailure): ProviderFailure {
  if (answer.httpStatus === 401 || answer.httpStatus === 403) return "unavailable";
  if (answer.httpStatus === 429) return "rate_limited";
  if (answer.httpStatus === 408 || answer.httpStatus === 504) return "timeout";
  if (answer.httpStatus !== null && answer.httpStatus >= 500) return "unavailable";
  if (answer.httpStatus === 400 || answer.httpStatus === 422) {
    return NO_ROUTE.test(errorFields(answer.body)) ? "no_route" : "invalid_response";
  }
  return answer.status;
}

/**
 * How long to pause after a 429: Retry-After (parsed by `parseRetryAfter`), else
 * `x-ratelimit-reset` (unix seconds), capped at `MAX_BACKOFF_MS`; null when neither is usable.
 */
export function zeroxBackOffMs(answer: ZeroxHttpFailure, now: number): number | null {
  if (answer.httpStatus !== 429) return null;
  if (answer.retryAfterMs !== null) {
    return answer.retryAfterMs > 0 ? Math.min(answer.retryAfterMs, MAX_BACKOFF_MS) : null;
  }
  const reset = answer.headers?.get("x-ratelimit-reset") ?? null;
  if (reset === null || !/^\d{1,12}$/.test(reset.trim())) return null;
  const ms = Number.parseInt(reset, 10) * 1000 - now;
  return ms > 0 ? Math.min(ms, MAX_BACKOFF_MS) : null;
}
