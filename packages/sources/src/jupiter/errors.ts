/**
 * Jupiter's failures → provider statuses (jupiter/NOTES.md). No route is HTTP 400 with an
 * `error` text ("No routes found", "Failed to get quotes"), never an error code; a 429 carries
 * `x-ratelimit-reset` in unix seconds, which sets our back-off. Everything else keeps the
 * helper's default mapping; a malformed 200 is the parser's `invalid_response`.
 */
import type { HttpAnswer, ProviderFailure } from "../http-source";

/** The longest back-off we take from Jupiter's own reset header. */
export const MAX_JUPITER_BACKOFF_MS = 60_000;

type Failed = Extract<HttpAnswer, { ok: false }>;

export function jupiterFailure(answer: Failed): ProviderFailure {
  if (answer.httpStatus === 400) return "no_route";
  return answer.status;
}

/** How long to back off after a 429: Retry-After, else x-ratelimit-reset; null when neither. */
export function jupiterBackOffMs(answer: Failed, now: number): number | null {
  if (answer.httpStatus !== 429) return null;
  if (answer.retryAfterMs !== null) return Math.min(answer.retryAfterMs, MAX_JUPITER_BACKOFF_MS);
  const reset = answer.headers?.get("x-ratelimit-reset") ?? null;
  if (reset === null || !/^\d{1,12}$/.test(reset.trim())) return null;
  const ms = Number.parseInt(reset, 10) * 1000 - now;
  return ms > 0 ? Math.min(ms, MAX_JUPITER_BACKOFF_MS) : null;
}
