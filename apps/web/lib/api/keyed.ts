/**
 * Keyed requests: one in-flight request and one AbortController per key. Callers that ask for
 * the same key share the request; when the last holder lets go of a key still in flight, its
 * controller aborts. The abort is deferred one microtask so a holder that lets go and asks
 * again at once (React's strict-mode remount) joins the same request instead of starting two.
 * Nothing is cached once a request settles.
 */

import type { AnyErrorCode } from "@upb/core/contract/errors";
import { errorCodeOf } from "@upb/core/contract/errors";

interface Flight<T> {
  controller: AbortController;
  promise: Promise<T>;
  holders: number;
}

export interface KeyedRequests<T> {
  /** Starts the request for `key`, or joins the one in flight. */
  acquire(key: string, run: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** One holder lets go; the last one aborts a request still in flight. */
  release(key: string): void;
  /** Keys with a request in flight. */
  inFlight(): string[];
}

export function createKeyedRequests<T>(
  defer: (fn: () => void) => void = queueMicrotask,
): KeyedRequests<T> {
  const flights = new Map<string, Flight<T>>();

  return {
    acquire(key, run) {
      const current = flights.get(key);
      if (current !== undefined) {
        current.holders += 1;
        return current.promise;
      }
      const controller = new AbortController();
      // A run that throws synchronously still rejects the shared promise.
      const promise = new Promise<T>((resolve) => resolve(run(controller.signal))).finally(() => {
        if (flights.get(key)?.promise === promise) flights.delete(key);
      });
      flights.set(key, { controller, promise, holders: 1 });
      return promise;
    },
    release(key) {
      const flight = flights.get(key);
      if (flight === undefined) return;
      flight.holders -= 1;
      if (flight.holders > 0) return;
      defer(() => {
        if (flights.get(key) === flight && flight.holders === 0) {
          flights.delete(key);
          flight.controller.abort();
        }
      });
    },
    inFlight: () => Array.from(flights.keys()),
  };
}

export type ResourceStatus = "idle" | "loading" | "ready" | "error";

export interface ResourceState<T> {
  key: string | null;
  status: ResourceStatus;
  /** Only ever the answer for `key`. */
  data: T | null;
  error: AnyErrorCode | null;
}

export interface Resource<T> {
  get(): ResourceState<T>;
  subscribe(listener: () => void): () => void;
  /** Follows `key`: lets go of the previous one, and drops any answer that comes back for it. */
  setKey(key: string | null, run: ((signal: AbortSignal) => Promise<T>) | null): void;
}

const IDLE = { key: null, status: "idle", data: null, error: null } as const;

/** One consumer's view of a keyed request, for useSyncExternalStore. */
export function createResource<T>(requests: KeyedRequests<T>): Resource<T> {
  let state: ResourceState<T> = IDLE;
  const listeners = new Set<() => void>();
  const set = (next: ResourceState<T>) => {
    state = next;
    for (const listener of listeners) listener();
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setKey(key, run) {
      if (key === state.key) return;
      if (state.key !== null) requests.release(state.key);
      if (key === null || run === null) {
        set(IDLE);
        return;
      }
      set({ key, status: "loading", data: null, error: null });
      requests.acquire(key, run).then(
        (data) => {
          if (state.key === key) set({ key, status: "ready", data, error: null });
        },
        (error: unknown) => {
          if (state.key !== key) return;
          // Anything that is not an API or client error is a bug in the web: say so, never hang.
          set({ key, status: "error", data: null, error: errorCodeOf(error) ?? "internal" });
        },
      );
    },
  };
}
