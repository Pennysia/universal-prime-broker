/**
 * DFlow HTTP failure mapping to `ProviderStatus` (dflow/NOTES.md).
 * Documented `400` error codes for unroutable pairs (`route_not_found`, `price_impact_too_high`,
 * `use_order_endpoint_for_prediction_markets`, `route_is_empty`, `route_too_long`) map to
 * `no_route`; other `400` errors map to `invalid_response`; `401`/`403` and `5xx` map to
 * `unavailable`; `408`/`504` map to `timeout`; `429` maps to `rate_limited` and feeds
 * `Retry-After` (or `x-ratelimit-reset`, capped at `MAX_BACKOFF_MS`) into the pace gate.
 */
import type { HttpAnswer, ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { MAX_BACKOFF_MS } from "../pace";

const NO_ROUTE_CODES = new Set([
  "route_not_found",
  "price_impact_too_high",
  "use_order_endpoint_for_prediction_markets",
  "route_is_empty",
  "route_too_long",
]);

type Failed = Extract<HttpAnswer, { ok: false }>;

/** Maps a failed DFlow HTTP answer to a closed `ProviderFailure` status. */
export function dflowFailure(answer: Failed): ProviderFailure {
  if (answer.httpStatus === 400) {
    const code = asRecord(answer.body)?.["code"];
    return typeof code === "string" && NO_ROUTE_CODES.has(code) ? "no_route" : "invalid_response";
  }
  return answer.status;
}

/** Back-off duration after a 429: `Retry-After`, else `x-ratelimit-reset`, capped at 60 s. */
export function dflowBackOffMs(answer: Failed, now: number): number | null {
  if (answer.httpStatus !== 429) return null;
  if (answer.retryAfterMs !== null && answer.retryAfterMs > 0) {
    return Math.min(answer.retryAfterMs, MAX_BACKOFF_MS);
  }
  const reset = answer.headers?.get("x-ratelimit-reset") ?? null;
  if (reset === null || !/^\d{1,12}$/.test(reset.trim())) return null;
  const ms = Number.parseInt(reset, 10) * 1000 - now;
  return ms > 0 ? Math.min(ms, MAX_BACKOFF_MS) : null;
}
