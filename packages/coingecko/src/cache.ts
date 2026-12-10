/**
 * Memory-only caches for CoinGecko data (ADR 0004): every entry expires within 24 hours,
 * nothing is written to disk, and the map is bounded. Failures are never cached by callers.
 */
import type { Clock } from "@upb/core/model/runtime";

/** CoinGecko's terms: refresh within 24 hours. No entry may live longer. */
export const CG_MAX_TTL_MS = 24 * 60 * 60_000;

export interface TtlCache<V> {
  get(key: string): V | undefined;
  /** The entry and when it was stored, for stale-while-revalidate. */
  entry(key: string): { value: V; storedAt: number } | undefined;
  set(key: string, value: V, ttlMs: number): void;
  delete(key: string): void;
  size(): number;
  clear(): void;
}

export function createTtlCache<V>(clock: Clock, maxEntries = 5_000): TtlCache<V> {
  const items = new Map<string, { value: V; storedAt: number; until: number }>();
  const live = (key: string) => {
    const item = items.get(key);
    if (item === undefined) return undefined;
    if (clock.now() >= item.until) {
      items.delete(key);
      return undefined;
    }
    return item;
  };
  return {
    get: (key) => live(key)?.value,
    entry(key) {
      const item = live(key);
      return item === undefined ? undefined : { value: item.value, storedAt: item.storedAt };
    },
    set(key, value, ttlMs) {
      const now = clock.now();
      items.delete(key);
      if (items.size >= maxEntries) {
        const oldest = items.keys().next();
        if (!oldest.done) items.delete(oldest.value);
      }
      items.set(key, { value, storedAt: now, until: now + Math.min(ttlMs, CG_MAX_TTL_MS) });
    },
    delete: (key) => {
      items.delete(key);
    },
    size: () => items.size,
    clear: () => items.clear(),
  };
}

/** Concurrent loads of one key share one promise; the entry is dropped when it settles. */
export function singleFlight<V>(): (key: string, load: () => Promise<V>) => Promise<V> {
  const inFlight = new Map<string, Promise<V>>();
  return (key, load) => {
    const running = inFlight.get(key);
    if (running !== undefined) return running;
    const promise = load().finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  };
}
