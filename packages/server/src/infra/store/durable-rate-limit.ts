/**
 * Durable sliding-window rate limiter implementing RateLimiter. Persists per-partition
 * request timestamps across restarts using periodic atomic write-rename snapshots and prunes
 * expired entries before each flush.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import {
  type BucketLimit,
  DEFAULT_MAX_KEYS,
  DEFAULT_MAX_PARTITIONS,
  type RateLimiter,
  type TakeResult,
} from "../rate-limit";
import { atomicWriteFile } from "./codec";

export const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const DEFAULT_PARTITION = "";
const MINUTE_MS = 60_000;

export interface DurableRateLimiterOptions {
  clock: Clock;
  timers?: Timers;
  flushIntervalMs?: number;
  maxKeys?: number;
  maxPartitions?: number;
  /** Optional fixed sliding window override in ms; otherwise derived from burst / perMinute. */
  windowMs?: number;
  log?: Logger;
}

export interface DurableRateLimiter extends RateLimiter {
  readonly filePath: string;
  /** Prunes expired timestamps and empty buckets, returning the number of keys removed. */
  prune(): number;
  /** Atomically persists current non-expired sliding-window state to disk. */
  flush(): Promise<void>;
  /** Starts periodic atomic flushing when timers were supplied. */
  start(): void;
  /** Stops periodic flushing and performs a final atomic flush. */
  stop(): Promise<void>;
}

interface WindowEntry {
  hits: number[];
  windowMs: number;
}

interface PersistedState {
  version: 1;
  savedAt: number;
  partitions: Record<string, Record<string, WindowEntry>>;
}

function positiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`durable rate limit: ${label} must be an integer >= 1`);
  }
}

function checkLimit(limit: BucketLimit): void {
  if (
    !Number.isSafeInteger(limit.perMinute) ||
    limit.perMinute < 1 ||
    !Number.isSafeInteger(limit.burst) ||
    limit.burst < 1
  ) {
    throw new RangeError("durable rate limit: perMinute and burst must be integers >= 1");
  }
}

function isWindowEntry(value: unknown): value is WindowEntry {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  if (typeof rec["windowMs"] !== "number" || !Number.isFinite(rec["windowMs"])) return false;
  if (rec["windowMs"] < 1 || !Array.isArray(rec["hits"])) return false;
  return rec["hits"].every((h) => typeof h === "number" && Number.isFinite(h));
}

function pruneHits(hits: number[], cutoff: number): void {
  let drop = 0;
  while (drop < hits.length && (hits[drop] ?? Number.NEGATIVE_INFINITY) <= cutoff) drop += 1;
  if (drop > 0) hits.splice(0, drop);
}

export function createDurableRateLimiter(
  filePath: string,
  options: DurableRateLimiterOptions,
): DurableRateLimiter {
  const { clock, timers, log } = options;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const maxPartitions = options.maxPartitions ?? DEFAULT_MAX_PARTITIONS;
  const flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  positiveInt(maxKeys, "maxKeys");
  positiveInt(maxPartitions, "maxPartitions");
  positiveInt(flushIntervalMs, "flushIntervalMs");
  if (options.windowMs !== undefined) positiveInt(options.windowMs, "windowMs");

  const partitions = new Map<string, Map<string, WindowEntry>>();
  let dirty = false;
  let flushHandle: TimerHandle | null = null;
  let writeChain: Promise<void> = Promise.resolve();

  // Reload persisted sliding-window state on startup; corrupt snapshots recover cleanly.
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<PersistedState>;
      const now = clock.now();
      if (parsed.version === 1 && typeof parsed.partitions === "object" && parsed.partitions) {
        for (const [partName, rawKeys] of Object.entries(parsed.partitions)) {
          if (partitions.size >= maxPartitions) break;
          if (typeof rawKeys !== "object" || rawKeys === null) continue;
          const bucketMap = new Map<string, WindowEntry>();
          for (const [key, rawEntry] of Object.entries(rawKeys)) {
            if (bucketMap.size >= maxKeys) break;
            if (!isWindowEntry(rawEntry)) continue;
            const hits = rawEntry.hits.filter((ts) => ts > now - rawEntry.windowMs && ts <= now);
            hits.sort((a, b) => a - b);
            if (hits.length > 0) {
              bucketMap.set(key, { hits, windowMs: rawEntry.windowMs });
            }
          }
          if (bucketMap.size > 0) partitions.set(partName, bucketMap);
        }
      }
    } catch {
      log?.warn("http.rate_limit_snapshot_corrupt", { filePath });
    }
  }

  function partitionMap(partition: string): Map<string, WindowEntry> {
    let buckets = partitions.get(partition);
    if (buckets !== undefined) {
      partitions.delete(partition);
      partitions.set(partition, buckets);
      return buckets;
    }
    buckets = new Map<string, WindowEntry>();
    partitions.set(partition, buckets);
    while (partitions.size > maxPartitions) {
      const oldest = partitions.keys().next().value;
      if (oldest === undefined) break;
      partitions.delete(oldest);
    }
    return buckets;
  }

  function pruneAll(): number {
    const now = clock.now();
    let removed = 0;
    for (const [partName, buckets] of partitions) {
      for (const [key, entry] of buckets) {
        pruneHits(entry.hits, now - entry.windowMs);
        if (entry.hits.length === 0) {
          buckets.delete(key);
          removed += 1;
        }
      }
      if (buckets.size === 0) partitions.delete(partName);
    }
    if (removed > 0) dirty = true;
    return removed;
  }

  function serializeState(): string {
    pruneAll();
    const out: Record<string, Record<string, WindowEntry>> = {};
    for (const [partName, buckets] of partitions) {
      const keys: Record<string, WindowEntry> = {};
      for (const [key, entry] of buckets) {
        keys[key] = { hits: [...entry.hits], windowMs: entry.windowMs };
      }
      out[partName] = keys;
    }
    const payload: PersistedState = {
      version: 1,
      savedAt: clock.now(),
      partitions: out,
    };
    return `${JSON.stringify(payload)}\n`;
  }

  function flushNow(force = true): Promise<void> {
    if (!force && !dirty) return writeChain;
    dirty = false;
    const next = writeChain.then(
      () => atomicWriteFile(filePath, serializeState()),
      () => atomicWriteFile(filePath, serializeState()),
    );
    writeChain = next.catch((thrown: unknown) => {
      const msg = thrown instanceof Error ? thrown.message : "unknown";
      log?.error("http.rate_limit_flush_failed", { error: msg });
    });
    return next;
  }

  return {
    filePath,
    size(partition) {
      if (partition !== undefined) return partitions.get(partition)?.size ?? 0;
      let total = 0;
      for (const buckets of partitions.values()) total += buckets.size;
      return total;
    },
    take(key, limit, partition = DEFAULT_PARTITION): TakeResult {
      checkLimit(limit);
      const buckets = partitionMap(partition);
      const now = clock.now();
      const windowMs =
        options.windowMs ?? Math.max(1, Math.ceil((limit.burst * MINUTE_MS) / limit.perMinute));
      const existing = buckets.get(key);
      const entry: WindowEntry =
        existing !== undefined ? { hits: existing.hits, windowMs } : { hits: [], windowMs };
      if (existing !== undefined) buckets.delete(key);

      pruneHits(entry.hits, now - windowMs);
      const ok = entry.hits.length < limit.burst;
      if (ok) entry.hits.push(now);
      buckets.set(key, entry);
      dirty = true;

      while (buckets.size > maxKeys) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }

      const oldestHit = entry.hits[0];
      const msUntilOldestExpires =
        oldestHit === undefined ? 0 : Math.max(1, oldestHit + windowMs - now);
      const remaining = Math.max(0, limit.burst - entry.hits.length);
      const resetS = entry.hits.length === 0 ? 0 : Math.ceil(msUntilOldestExpires / 1000);
      return {
        ok,
        limit: limit.burst,
        remaining,
        resetS,
        retryAfterS: ok ? null : Math.max(1, Math.ceil(msUntilOldestExpires / 1000)),
      };
    },
    prune: pruneAll,
    flush: () => flushNow(true),
    start() {
      if (flushHandle !== null || timers === undefined) return;
      flushHandle = timers.setInterval(() => {
        void flushNow(false);
      }, flushIntervalMs);
    },
    async stop() {
      if (flushHandle !== null && timers !== undefined) {
        timers.clearInterval(flushHandle);
        flushHandle = null;
      }
      await flushNow(true);
    },
  };
}
