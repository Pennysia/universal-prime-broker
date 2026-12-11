/**
 * In-memory single-flight RPC caches for order builds:
 * - `getMinimumBalanceForRentExemption`: 1 h TTL per account byte size
 * - `getLatestBlockhash`: short 8 s TTL so burst builds share one RPC call without wasting
 *   credits while preserving conservative blockhash age (`fetchedAt`) for ticket expiry.
 * Failures are never cached.
 */
import type { Lamports, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { Blockhash, Rpc } from "@upb/solana/types";

export const RENT_CACHE_TTL_MS = 60 * 60 * 1_000;
export const BLOCKHASH_CACHE_TTL_MS = 8_000;

export interface CachedBlockhash {
  readonly blockhash: Blockhash;
  readonly fetchedAt: UnixMs;
}

export type BlockhashReader = () => Promise<CachedBlockhash>;
export type RentReader = (size: number) => Promise<Lamports>;

/** Caches rent-exempt minimum per account size for 1 h with single-flight deduplication. */
export function createRentCache(
  rpc: Pick<Rpc, "getMinimumBalanceForRentExemption">,
  clock: Clock,
  ttlMs: number = RENT_CACHE_TTL_MS,
): RentReader {
  const entries = new Map<number, { value: Lamports; storedAt: number }>();
  const flights = new Map<number, Promise<Lamports>>();

  return (size) => {
    const hit = entries.get(size);
    if (hit !== undefined && clock.now() - hit.storedAt < ttlMs) {
      return Promise.resolve(hit.value);
    }
    const existing = flights.get(size);
    if (existing !== undefined) return existing;
    const pending = rpc
      .getMinimumBalanceForRentExemption(size)
      .then((lamports) => {
        entries.set(size, { value: lamports, storedAt: clock.now() });
        return lamports;
      })
      .finally(() => {
        flights.delete(size);
      });
    flights.set(size, pending);
    return pending;
  };
}

/** Caches latest blockhash for ~8 s with single-flight deduplication; records real `fetchedAt`. */
export function createBlockhashCache(
  rpc: Pick<Rpc, "getLatestBlockhash">,
  clock: Clock,
  ttlMs: number = BLOCKHASH_CACHE_TTL_MS,
): BlockhashReader {
  let entry: CachedBlockhash | null = null;
  let flight: Promise<CachedBlockhash> | null = null;

  return () => {
    if (entry !== null && clock.now() - entry.fetchedAt < ttlMs) {
      return Promise.resolve(entry);
    }
    if (flight !== null) return flight;
    const fetchedAt = clock.now();
    const pending = rpc
      .getLatestBlockhash()
      .then((blockhash) => {
        const next: CachedBlockhash = { blockhash, fetchedAt };
        entry = next;
        return next;
      })
      .finally(() => {
        flight = null;
      });
    flight = pending;
    return pending;
  };
}
