/**
 * The one stale-while-revalidate cache (design 2.1, "one of each"). Values, not promises, are
 * stored, so a failure is never cached and can never delete someone else's entry. Loads are
 * single-flight per key; a flight writes its value only if it is still the key's current
 * flight, so a delete() during a slow load wins. Every entry dies at freshMs + staleMs, which
 * may not exceed 24 h (CoinGecko data is never kept longer, ADR 0004); a sweep enforces it even
 * for keys nobody asks for again.
 */
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../module";
import { crashFields } from "./log";

export const HARD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_EVERY_MS = 60_000;

export interface CacheOptions {
  freshMs: number;
  staleMs: number;
  maxEntries: number;
}

export interface CacheStats {
  name: string;
  entries: number;
  hits: number;
  staleHits: number;
  misses: number;
  loads: number;
  failures: number;
}

export interface CacheFactory extends SwrCacheFactory {
  /** Starts the periodic sweep. */
  start(): void;
  /** Stops the sweep, aborts every load in flight and empties every cache. */
  stop(): void;
  /** Drops every entry past its hard age, in every cache. */
  sweep(): void;
  stats(): CacheStats[];
}

interface Entry<V> {
  value: V;
  storedAt: number;
}

interface Flight<V> {
  promise: Promise<V>;
  controller: AbortController;
}

interface Internal<V> extends SwrCache<V> {
  sweep(): void;
  stop(): void;
  stats(): CacheStats;
}

function checkOptions(name: string, options: CacheOptions): void {
  const { freshMs, staleMs, maxEntries } = options;
  const valid =
    Number.isSafeInteger(freshMs) &&
    Number.isSafeInteger(staleMs) &&
    Number.isSafeInteger(maxEntries) &&
    freshMs > 0 &&
    staleMs >= 0 &&
    maxEntries >= 1 &&
    freshMs + staleMs <= HARD_MAX_AGE_MS;
  if (!valid) throw new RangeError(`cache ${name}: bad options (fresh + stale ≤ 24 h)`);
}

function createCache<V>(
  name: string,
  options: CacheOptions,
  deps: { clock: Clock; log: Logger },
): Internal<V> {
  const { clock, log } = deps;
  const maxAge = options.freshMs + options.staleMs;
  const entries = new Map<string, Entry<V>>();
  const flights = new Map<string, Flight<V>>();
  const counts = { hits: 0, staleHits: 0, misses: 0, loads: 0, failures: 0 };

  function store(key: string, value: V): void {
    entries.delete(key);
    while (entries.size >= options.maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    entries.set(key, { value, storedAt: clock.now() });
  }

  function fly(key: string, load: (signal: AbortSignal) => Promise<V>): Flight<V> {
    const controller = new AbortController();
    const flight: Flight<V> = { controller, promise: Promise.resolve() as Promise<never> };
    counts.loads++;
    flight.promise = (async () => {
      try {
        const value = await load(controller.signal);
        if (flights.get(key) === flight) store(key, value);
        return value;
      } catch (thrown) {
        counts.failures++;
        throw thrown;
      } finally {
        if (flights.get(key) === flight) flights.delete(key);
      }
    })();
    flights.set(key, flight);
    return flight;
  }

  function live(key: string): Entry<V> | undefined {
    const entry = entries.get(key);
    if (entry === undefined) return undefined;
    if (clock.now() - entry.storedAt >= maxAge) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  }

  return {
    async get(key, load) {
      const entry = live(key);
      if (entry !== undefined) {
        if (clock.now() - entry.storedAt < options.freshMs) {
          counts.hits++;
          return entry.value;
        }
        counts.staleHits++;
        if (!flights.has(key)) {
          fly(key, load).promise.catch((thrown: unknown) => {
            log.warn("upstream.cache_refresh_failed", { cache: name, ...crashFields(thrown) });
          });
        }
        return entry.value;
      }
      counts.misses++;
      return (flights.get(key) ?? fly(key, load)).promise;
    },
    peek: (key) => live(key)?.value,
    delete(key) {
      entries.delete(key);
      flights.delete(key);
    },
    sweep() {
      for (const key of [...entries.keys()]) live(key);
    },
    stop() {
      for (const flight of flights.values()) flight.controller.abort();
      flights.clear();
      entries.clear();
    },
    stats: () => ({ name, entries: entries.size, ...counts }),
  };
}

export function createCacheFactory(deps: {
  clock: Clock;
  log: Logger;
  timers: Timers;
}): CacheFactory {
  const caches = new Map<string, Internal<unknown>>();
  let sweeper: TimerHandle | null = null;
  const sweep = () => {
    for (const cache of caches.values()) cache.sweep();
  };
  return {
    create<V>(name: string, options: CacheOptions): SwrCache<V> {
      if (caches.has(name)) throw new RangeError(`cache ${name}: already created`);
      checkOptions(name, options);
      const cache = createCache<V>(name, options, deps);
      caches.set(name, cache as Internal<unknown>);
      return cache;
    },
    start() {
      if (sweeper === null) sweeper = deps.timers.setInterval(sweep, SWEEP_EVERY_MS);
    },
    stop() {
      if (sweeper !== null) deps.timers.clearInterval(sweeper);
      sweeper = null;
      for (const cache of caches.values()) cache.stop();
    },
    sweep,
    stats: () => [...caches.values()].map((cache) => cache.stats()),
  };
}
