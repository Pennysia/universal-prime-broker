/**
 * Per-client token buckets on an injected clock, partitioned by route key. A bucket holds
 * `burst` requests and refills at `perMinute`; each partition has its own LRU-bounded map so
 * floods on cheap public reads cannot evict active buckets for expensive routes. Every answer
 * carries the standard RateLimit-* fields, and a refusal also carries Retry-After.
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
  take(key: string, limit: BucketLimit, partition?: string): TakeResult;
  /** Active buckets in one partition, or across all partitions when omitted. */
  size(partition?: string): number;
}

export const DEFAULT_MAX_KEYS = 10_000;
export const DEFAULT_MAX_PARTITIONS = 128;

const DEFAULT_PARTITION = "";

/** Fixed-point: one request is UNIT units, and a bucket gains perMinute units per ms. */
const UNIT = 60_000;

interface Bucket {
  units: number;
  at: number;
}

function positiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`rate limit: ${label} must be an integer ≥ 1`);
  }
}

function check(limit: BucketLimit): void {
  if (
    !Number.isSafeInteger(limit.perMinute) ||
    limit.perMinute < 1 ||
    !Number.isSafeInteger(limit.burst) ||
    limit.burst < 1
  ) {
    throw new RangeError("rate limit: perMinute and burst must be integers ≥ 1");
  }
}

export function createRateLimiter(options: {
  clock: Clock;
  maxKeys?: number;
  maxPartitions?: number;
}): RateLimiter {
  const { clock } = options;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const maxPartitions = options.maxPartitions ?? DEFAULT_MAX_PARTITIONS;
  positiveInt(maxKeys, "maxKeys");
  positiveInt(maxPartitions, "maxPartitions");
  const partitions = new Map<string, Map<string, Bucket>>();

  function bucketMap(partition: string): Map<string, Bucket> {
    let buckets = partitions.get(partition);
    if (buckets !== undefined) {
      partitions.delete(partition);
      partitions.set(partition, buckets);
      return buckets;
    }
    buckets = new Map<string, Bucket>();
    partitions.set(partition, buckets);
    while (partitions.size > maxPartitions) {
      const oldest = partitions.keys().next().value;
      if (oldest === undefined) break;
      partitions.delete(oldest);
    }
    return buckets;
  }

  return {
    size(partition) {
      if (partition !== undefined) return partitions.get(partition)?.size ?? 0;
      let total = 0;
      for (const buckets of partitions.values()) total += buckets.size;
      return total;
    },
    take(key, limit, partition = DEFAULT_PARTITION) {
      check(limit);
      const buckets = bucketMap(partition);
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
