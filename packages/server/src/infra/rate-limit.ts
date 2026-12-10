/**
 * Per-client token buckets on an injected clock. A bucket holds `burst` requests and refills at
 * `perMinute`; the map is bounded (least recently used goes first), so a flood of new clients
 * costs bounded memory. Every answer carries the standard RateLimit-* fields, and a refusal
 * also carries Retry-After.
 */
import type { Clock } from "@upb/core/model/runtime";

export interface BucketLimit {
  perMinute: number;
  burst: number;
}

export interface TakeResult {
  ok: boolean;
  /** The bucket size. */
  limit: number;
  /** Whole requests left after this one. */
  remaining: number;
  /** Seconds until the bucket is full again. */
  resetS: number;
  /** Seconds until one request is allowed; null when this one was. */
  retryAfterS: number | null;
}

export interface RateLimiter {
  take(key: string, limit: BucketLimit): TakeResult;
  size(): number;
}

export const DEFAULT_MAX_KEYS = 10_000;

/** Fixed-point: one request is UNIT units, and a bucket gains perMinute units per ms. */
const UNIT = 60_000;

interface Bucket {
  units: number;
  at: number;
}

function check(limit: BucketLimit): void {
  const ok = (n: number) => Number.isSafeInteger(n) && n >= 1;
  if (!ok(limit.perMinute) || !ok(limit.burst)) {
    throw new RangeError("rate limit: perMinute and burst must be integers ≥ 1");
  }
}

export function createRateLimiter(options: { clock: Clock; maxKeys?: number }): RateLimiter {
  const { clock } = options;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const buckets = new Map<string, Bucket>();

  return {
    size: () => buckets.size,
    take(key, limit) {
      check(limit);
      const now = clock.now();
      const capacity = limit.burst * UNIT;
      const previous = buckets.get(key);
      let units = capacity;
      if (previous !== undefined) {
        const elapsed = Math.max(0, now - previous.at);
        units = Math.min(capacity, previous.units + elapsed * limit.perMinute);
        buckets.delete(key);
      }
      const ok = units >= UNIT;
      if (ok) units -= UNIT;
      buckets.set(key, { units, at: now });
      while (buckets.size > maxKeys) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
      const msToFull = Math.ceil((capacity - units) / limit.perMinute);
      const msToOne = ok ? 0 : Math.ceil((UNIT - units) / limit.perMinute);
      return {
        ok,
        limit: limit.burst,
        remaining: Math.floor(units / UNIT),
        resetS: Math.ceil(msToFull / 1000),
        retryAfterS: ok ? null : Math.max(1, Math.ceil(msToOne / 1000)),
      };
    },
  };
}

/** RateLimit-Limit / -Remaining / -Reset, plus Retry-After on a refusal. */
export function rateLimitHeaders(result: TakeResult): Record<string, string> {
  const headers: Record<string, string> = {
    "ratelimit-limit": String(result.limit),
    "ratelimit-remaining": String(result.remaining),
    "ratelimit-reset": String(result.resetS),
  };
  if (result.retryAfterS !== null) headers["retry-after"] = String(result.retryAfterS);
  return headers;
}
