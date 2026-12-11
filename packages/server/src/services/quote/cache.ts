/**
 * Two small in-memory maps, bounded and swept on write:
 * - by request key: the PROMISE of a book (single flight: equal requests share one fan-out),
 *   kept min(4 s, book expiry − 1 s) once it resolves, so nobody is served a book about to
 *   expire. A failure (no_offers, a crash) is dropped at once, never cached.
 * - by quote id: the book and the provider quote behind each offer, until the book expires, so
 *   build can load exactly the offer the user saw. Provider payloads live only here, server-side;
 *   the book the route sends is encoded through the contract, which has no field for them.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { QuoteBook } from "@upb/core/model/offer";
import type { Clock } from "@upb/core/model/runtime";
import type { ProviderQuote } from "@upb/sources/types";
import type { QuotedOffer } from "../../apis";

export const BOOK_TTL_MS = 4_000;
export const EXPIRY_MARGIN_MS = 1_000;
export const MAX_ENTRIES = 1_000;

export interface QuoteEntry {
  book: QuoteBook;
  /** The provider quote behind each offer id. Server-only. */
  quotes: ReadonlyMap<string, ProviderQuote>;
}

/** How long a resolved book may be shared: min(4 s, expiry − 1 s − now); ≤ 0 = not at all. */
export function bookTtl(book: QuoteBook, now: UnixMs): number {
  return Math.min(BOOK_TTL_MS, book.expiresAt - EXPIRY_MARGIN_MS - now);
}

interface Flight {
  promise: Promise<QuoteEntry>;
  /** Infinity while the load runs. */
  until: number;
  /** Quote id once resolved, so cache hits also keep the quote hot in byId. */
  quoteId: string | null;
}

export interface QuoteCache {
  /** One shared load per key; a resolved book is reused for its TTL. */
  get(key: string, load: () => Promise<QuoteEntry>): Promise<QuoteEntry>;
  /** The offer as quoted, or null when unknown or past its expiry (→ quote_expired). */
  loadQuotedOffer(quoteId: string, offerId: string, now: UnixMs): QuotedOffer | null;
  size(): { flights: number; quotes: number };
  clear(): void;
}

function touch<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
}

export function createQuoteCache(deps: { clock: Clock; maxEntries?: number }): QuoteCache {
  const { clock } = deps;
  const max = deps.maxEntries ?? MAX_ENTRIES;
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new RangeError("quote cache: maxEntries must be an integer ≥ 1");
  }
  const flights = new Map<string, Flight>();
  const byId = new Map<string, QuoteEntry>();

  const sweepFlights = (now: number) => {
    for (const [key, flight] of flights) if (flight.until <= now) flights.delete(key);
  };

  const sweepQuotes = (now: number) => {
    for (const [id, entry] of byId) if (entry.book.expiresAt <= now) byId.delete(id);
  };

  /** Drops expired flights first, then oldest resolved flights; in-flight entries go last. */
  const evictFlights = (now: number) => {
    sweepFlights(now);
    while (flights.size >= max) {
      let victim: string | undefined;
      for (const [key, flight] of flights) {
        if (flight.until < Infinity) {
          victim = key;
          break;
        }
      }
      victim ??= flights.keys().next().value;
      if (victim === undefined) return;
      flights.delete(victim);
    }
  };

  /** Always drops every expired quote before falling back to LRU eviction of active ones. */
  const evictQuotes = (now: number) => {
    sweepQuotes(now);
    while (byId.size >= max) {
      const oldest = byId.keys().next().value;
      if (oldest === undefined) return;
      byId.delete(oldest);
    }
  };

  return {
    get(key, load) {
      const now = clock.now();
      const found = flights.get(key);
      if (found !== undefined) {
        if (found.until > now) {
          if (found.quoteId === null) {
            touch(flights, key, found);
            return found.promise;
          }
          const stored = byId.get(found.quoteId);
          if (stored !== undefined && stored.book.expiresAt > now) {
            touch(flights, key, found);
            touch(byId, found.quoteId, stored);
            return found.promise;
          }
          if (stored !== undefined) byId.delete(found.quoteId);
        }
        flights.delete(key);
      }
      evictFlights(now);
      sweepQuotes(now);
      const flight: Flight = {
        promise: Promise.resolve() as Promise<never>,
        until: Infinity,
        quoteId: null,
      };
      // Registered before the load starts, so even a load that throws at once is removed.
      flights.set(key, flight);
      flight.promise = (async () => {
        try {
          const entry = await load();
          const at = clock.now();
          const ttl = bookTtl(entry.book, at);
          if (flights.get(key) === flight) {
            if (ttl > 0) {
              flight.until = at + ttl;
              flight.quoteId = entry.book.quoteId;
              touch(flights, key, flight);
            } else {
              flights.delete(key);
            }
          }
          if (entry.book.expiresAt > at) {
            evictQuotes(at);
            byId.set(entry.book.quoteId, entry);
          } else {
            sweepQuotes(at);
          }
          return entry;
        } catch (thrown) {
          if (flights.get(key) === flight) flights.delete(key);
          throw thrown;
        }
      })();
      return flight.promise;
    },

    loadQuotedOffer(quoteId, offerId, now) {
      const entry = byId.get(quoteId);
      if (entry === undefined) return null;
      if (now >= entry.book.expiresAt) {
        byId.delete(quoteId);
        return null;
      }
      const offer = entry.book.offers.find((o) => o.id === offerId);
      const providerQuote = entry.quotes.get(offerId);
      if (offer === undefined || providerQuote === undefined) return null;
      if (now >= offer.expiresAt) return null;
      touch(byId, quoteId, entry);
      const { book } = entry;
      return {
        offer,
        request: book.request,
        providerQuote,
        book: { quoteId: book.quoteId, reference: book.reference, createdAt: book.createdAt },
      };
    },

    size: () => ({ flights: flights.size, quotes: byId.size }),
    clear() {
      flights.clear();
      byId.clear();
    },
  };
}
