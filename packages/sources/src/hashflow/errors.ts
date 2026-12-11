/**
 * Hashflow HTTP failures → provider statuses and pacing back-off (hashflow/NOTES.md).
 * - 401 and 403 (Cloudflare HTML without a key) map to `unavailable` and log `auth`; the
 *   body is never read or forwarded.
 * - 429 maps to `rate_limited` and passes `Retry-After` (capped at MAX_BACKOFF_MS) into the
 *   pace gate; when absent, `null` triggers the gate's 10 s default back-off.
 * - 408/504/abort map to `timeout`; 5xx to `unavailable`; bad 200 or other 4xx to
 *   `invalid_response`.
 */
import type { Logger } from "@upb/core/model/runtime";
import type { HttpAnswer, ProviderFailure } from "../http-source";
import { MAX_BACKOFF_MS } from "../pace";

export type FailedHttpAnswer = Extract<HttpAnswer, { ok: false }>;

export function isAuthFailure(answer: FailedHttpAnswer): boolean {
  return answer.httpStatus === 401 || answer.httpStatus === 403;
}

export function hashflowFailure(answer: FailedHttpAnswer, log?: Logger): ProviderFailure {
  if (isAuthFailure(answer)) {
    log?.warn("quote.refused", { provider: "hashflow", reason: "auth" });
    return "unavailable";
  }
  return answer.status;
}

/** Back-off duration in ms from a 429 Retry-After header, capped at MAX_BACKOFF_MS; else null. */
export function hashflowBackOffMs(answer: FailedHttpAnswer): number | null {
  if (answer.httpStatus !== 429) return null;
  if (answer.retryAfterMs === null) return null;
  return Math.min(answer.retryAfterMs, MAX_BACKOFF_MS);
}
