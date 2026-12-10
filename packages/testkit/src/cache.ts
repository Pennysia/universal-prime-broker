import type { Clock } from "@upb/core/model/runtime";

export interface MemoryCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V, ttlMs: number): void;
  delete(key: string): void;
  size(): number;
}

/** A plain TTL map on an injected clock, for tests that need a cache double. */
export function memoryCache<V>(clock: Clock): MemoryCache<V> {
  const items = new Map<string, { value: V; until: number }>();
  return {
    get(key) {
      const item = items.get(key);
      if (item === undefined) return undefined;
      if (clock.now() >= item.until) {
        items.delete(key);
        return undefined;
      }
      return item.value;
    },
    set: (key, value, ttlMs) => {
      items.set(key, { value, until: clock.now() + ttlMs });
    },
    delete: (key) => {
      items.delete(key);
    },
    size: () => items.size,
  };
}
