/**
 * The in-memory OrderStore (design 2.4, J4): a bounded map with a 24 h TTL and an index by
 * signature. `claimSubmit` is the one compare-and-set that moves an order from `built` to
 * `submitting`, writing the signature and the signed bytes before anything is sent (M11); it is
 * synchronous, so it is atomic within one Node process. Only claimSubmit writes a signature:
 * an update may not change the id, the message, the signature or the signed bytes. Receipts
 * carry CoinGecko-derived values, so orders live only in memory and go within 24 hours
 * (ADR 0004). A persistent adapter must pass the same conformance suite (store-suite.ts).
 * Consequence, stated in the README: a restart forgets orders in flight; the chain does not.
 */
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import type { ClaimResult, OrderStore, StoredOrder } from "../../apis";

export const ORDER_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ORDERS = 5_000;

export interface MemoryOrderStoreOptions {
  clock: Clock;
  maxEntries?: number;
  ttlMs?: number;
}

export function isInFlight(order: Pick<StoredOrder, "state">): boolean {
  return order.state === "submitting" || order.state === "submitted";
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Eviction priority when the store is at capacity (lower evicted first; null = never evict):
 * 0: expired or failed orders, and built tickets already past expiresAt
 * 1: active built orders whose ticket has not expired yet
 * 2: unexpired landed orders (protects receipts and via-UPB attribution)
 */
function evictionTier(order: StoredOrder, now: number): number | null {
  if (isInFlight(order)) return null;
  if (order.state === "failed" || order.state === "expired") return 0;
  if (order.state === "built") return now >= order.expiresAt ? 0 : 1;
  return 2;
}

export function createMemoryOrderStore(options: MemoryOrderStoreOptions): OrderStore {
  const { clock } = options;
  const maxEntries = options.maxEntries ?? MAX_ORDERS;
  const ttlMs = options.ttlMs ?? ORDER_TTL_MS;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("order store: maxEntries must be a positive integer");
  }
  // Insertion order is creation order, so iteration visits the oldest first.
  const orders = new Map<string, StoredOrder>();
  const bySignature = new Map<string, string>();

  const expired = (order: StoredOrder, now: number) => now - order.createdAt >= ttlMs;

  const remove = (id: string) => {
    const order = orders.get(id);
    if (order?.signature != null && bySignature.get(order.signature) === id) {
      bySignature.delete(order.signature);
    }
    orders.delete(id);
  };

  const sweep = (now: number) => {
    for (const [id, order] of orders) if (expired(order, now)) remove(id);
  };

  const live = (id: string): StoredOrder | null => {
    const order = orders.get(id);
    if (order === undefined) return null;
    if (expired(order, clock.now())) {
      remove(id);
      return null;
    }
    return order;
  };

  /**
   * Room for one more: evict expired/failed orders first, then active built orders, then
   * unexpired landed orders; never evict in-flight orders.
   */
  const makeRoom = (now: number) => {
    while (orders.size >= maxEntries) {
      let victim: string | null = null;
      let victimTier = Number.POSITIVE_INFINITY;
      for (const [id, order] of orders) {
        const tier = evictionTier(order, now);
        if (tier === null) continue;
        if (tier < victimTier) {
          victim = id;
          victimTier = tier;
          if (tier === 0) break;
        }
      }
      if (victim === null) throw new ApiError("unavailable", "Order store is full");
      remove(victim);
    }
  };

  return {
    put(order) {
      const now = clock.now();
      sweep(now);
      const existing = orders.get(order.id);
      if (existing !== undefined) {
        throw new RangeError("order store: put may not replace an order; use update");
      }
      if (order.signature !== null || order.signedWire !== null) {
        throw new RangeError("order store: only claimSubmit writes a signature");
      }
      makeRoom(now);
      orders.set(order.id, order);
    },

    get: live,

    findBySignature(signature) {
      const id = bySignature.get(signature);
      return id === undefined ? null : live(id);
    },

    claimSubmit(id, now: UnixMs, signature, signedWire): ClaimResult {
      const order = live(id);
      if (order === null) return { ok: false, reason: "not_found", order: null };
      if (order.state !== "built") return { ok: false, reason: "state", order };
      if (now >= order.expiresAt) return { ok: false, reason: "expired", order };
      // Two orders with byte-identical messages share a signature; only one may claim it.
      const holder = bySignature.get(signature);
      if (holder !== undefined && holder !== id) return { ok: false, reason: "state", order };
      const next: StoredOrder = {
        ...order,
        state: "submitting",
        signature,
        signedWire: Uint8Array.from(signedWire),
      };
      orders.set(id, next);
      bySignature.set(signature, id);
      return { ok: true, order: next };
    },

    update(id, change) {
      const current = live(id);
      if (current === null) return null;
      const next = change(current);
      const frozen =
        next.id === current.id &&
        next.signature === current.signature &&
        sameBytes(next.signedWire, current.signedWire) &&
        sameBytes(next.message, current.message);
      if (!frozen) {
        throw new RangeError(
          "order store: an update may not change the id, message, signature or signed bytes",
        );
      }
      orders.set(id, next);
      return next;
    },

    inFlight() {
      const now = clock.now();
      const out: StoredOrder[] = [];
      for (const order of orders.values()) {
        if (isInFlight(order) && !expired(order, now)) out.push(order);
      }
      return out;
    },
  };
}
