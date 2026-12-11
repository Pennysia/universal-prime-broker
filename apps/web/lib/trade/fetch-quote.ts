/**
 * Keyed quote fetching (design 6.3): one request and one AbortController per quote key, through
 * the shared keyed-request registry. When the inputs move to a new key the old request is let go
 * (and aborted once no one holds it), and whatever it answers is dropped by the trade store.
 * Attempts and consecutive failures are counted per key for the refresh policy.
 */
import type { ApiClient } from "@upb/core/contract/client";
import { errorCodeOf } from "@upb/core/contract/errors";
import type { UnixMs } from "@upb/core/model/amount";
import type { QuoteBook } from "@upb/core/model/offer";
import type { Clock } from "@upb/core/model/runtime";
import type { KeyedRequests } from "../api/keyed";
import type { TradeStore } from "./store";

export interface QuoteAttempts {
  /** The key these numbers are for. */
  key: string | null;
  lastAttemptAt: UnixMs | null;
  failures: number;
}

export interface QuoteFetcher {
  /** Quotes the store's current key, unless a request for it is already in flight. */
  fetch(): void;
  /** Follows the store: lets go of a request whose key is no longer current. */
  sync(): void;
  /** Attempts for the store's current key. */
  attempts(): QuoteAttempts;
  /**
   * Lets go of the request in flight (unmount); its answer is dropped. The fetcher stays usable,
   * so a remount (React's strict mode runs effects twice) quotes again.
   */
  stop(): void;
}

export interface QuoteFetcherDeps {
  api: Pick<ApiClient, "quote">;
  requests: KeyedRequests<QuoteBook>;
  store: TradeStore;
  clock: Clock;
}

const NONE: QuoteAttempts = { key: null, lastAttemptAt: null, failures: 0 };
const requestKey = (key: string) => `quote:${key}`;

export function createQuoteFetcher(deps: QuoteFetcherDeps): QuoteFetcher {
  const { api, requests, store, clock } = deps;
  let flight: { key: string; promise: Promise<QuoteBook> } | null = null;
  let attempts: QuoteAttempts = NONE;

  const letGo = () => {
    if (flight === null) return;
    requests.release(requestKey(flight.key), flight.promise);
    flight = null;
  };

  const sync = () => {
    const { key, phase } = store.get();
    if (phase === "order") {
      if (flight !== null) {
        const droppedKey = flight.key;
        letGo();
        store.setLoading(droppedKey, false);
      }
      return;
    }
    if (flight !== null && flight.key !== key) letGo();
    if (attempts.key !== key) attempts = { ...NONE, key };
  };

  return {
    fetch() {
      sync();
      const { key, request, phase } = store.get();
      if (phase === "order" || key === null || request === null || flight !== null) return;
      const promise = requests.acquire(requestKey(key), (signal) => api.quote(request, { signal }));
      const current = { key, promise };
      flight = current;
      attempts = { key, lastAttemptAt: clock.now(), failures: attempts.failures };
      store.setLoading(key, true);
      promise.then(
        (book) => {
          if (flight !== current) return;
          flight = null;
          if (attempts.key === key) attempts = { ...attempts, failures: 0 };
          store.receiveBook(key, book);
        },
        (error: unknown) => {
          if (flight !== current) return;
          flight = null;
          if (attempts.key === key) attempts = { ...attempts, failures: attempts.failures + 1 };
          store.receiveError(key, errorCodeOf(error) ?? "internal");
        },
      );
    },
    sync,
    attempts() {
      return attempts.key === store.get().key ? attempts : { ...NONE, key: store.get().key };
    },
    stop() {
      if (flight !== null) store.setLoading(flight.key, false);
      letGo();
    },
  };
}
