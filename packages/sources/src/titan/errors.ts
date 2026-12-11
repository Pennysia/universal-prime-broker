/**
 * Titan Developers Portal failures -> ProviderStatus and 429 back-off (titan/NOTES.md).
 * - 404 with `code: -7` and `metadata.errors` -> `no_route` (404 without `metadata.errors` is a
 *   pre-routing validation error, kept as `invalid_response`).
 * - 429 `rate_limited` -> `rate_limited`, backing off for `Retry-After` or `x-ratelimit-reset`
 *   (both relative seconds per Titan docs), capped at `MAX_BACKOFF_MS`.
 * - 429 `allowance_exhausted` -> `rate_limited` with `MAX_BACKOFF_MS` (monthly credits spent).
 * - 401 (`invalid_api_key`), 403, 5xx -> `unavailable`.
 * - 400 (malformed or out-of-bounds parameter) and bad 200 -> `invalid_response`.
 */
import type { HttpAnswer, ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

export type TitanHttpFailure = Extract<HttpAnswer, { ok: false }>;

function platformErrorCode(body: unknown): string | null {
  const err = asRecord(asRecord(body)?.["error"]);
  return typeof err?.["code"] === "string" ? err["code"] : null;
}

function isNoRoute404(body: unknown): boolean {
  const rec = asRecord(body);
  if (rec === null || rec["code"] !== -7) return false;
  const meta = asRecord(rec["metadata"]);
  return asRecord(meta?.["errors"]) !== null;
}

export function titanFailure(answer: TitanHttpFailure): ProviderFailure {
  if (answer.httpStatus === 404 && isNoRoute404(answer.body)) return "no_route";
  if (answer.httpStatus === 429) return "rate_limited";
  if (answer.httpStatus === 401 || answer.httpStatus === 403) return "unavailable";
  return answer.status;
}

/**
 * How long to back off after a 429: MAX_BACKOFF_MS on `allowance_exhausted`, else Retry-After,
 * else Titan's `x-ratelimit-reset` (relative seconds until capacity frees), capped at
 * MAX_BACKOFF_MS. Returns null when no hint is present so the pace gate uses its default.
 */
export function titanBackOffMs(answer: TitanHttpFailure): number | null {
  if (answer.httpStatus !== 429) return null;
  if (platformErrorCode(answer.body) === "allowance_exhausted") return MAX_BACKOFF_MS;
  if (answer.retryAfterMs !== null && answer.retryAfterMs > 0) {
    return Math.min(answer.retryAfterMs, MAX_BACKOFF_MS);
  }
  const reset = answer.headers?.get("x-ratelimit-reset") ?? null;
  if (reset === null || !/^\d{1,6}$/.test(reset.trim())) return null;
  const ms = Number.parseInt(reset.trim(), 10) * 1_000;
  return ms > 0 ? Math.min(ms, MAX_BACKOFF_MS) : null;
}
