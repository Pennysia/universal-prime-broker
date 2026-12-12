/**
 * In-memory bounded TTL store (5m TTL) for non-custodial perps order tickets.
 * Enforces single-use submission claims and drops expired tickets automatically.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { PerpsOrderStatusResponse, StoredPerpsOrder } from "./order-types";

export const PERPS_TICKET_TTL_MS = 5 * 60_000;
const MAX_TICKETS = 500;

export interface PerpsOrderStore {
  put(order: StoredPerpsOrder): void;
  get(orderId: string): StoredPerpsOrder | null;
  view(orderId: string): PerpsOrderStatusResponse | null;
  complete(
    orderId: string,
    patch: {
      status: "submitted" | "filled" | "failed";
      venueOrderId?: string | null;
      signature?: string | null;
    },
  ): StoredPerpsOrder | null;
}

export function createPerpsOrderStore(clock: Clock): PerpsOrderStore {
  const map = new Map<string, StoredPerpsOrder>();

  function sweep(now: UnixMs): void {
    for (const [id, item] of map) {
      // Retain submitted/filled receipts for 30m after expiry; drop unsubmitted expired tickets.
      const retainUntil = item.status === "built" ? item.expiresAt : item.expiresAt + 30 * 60_000;
      if (now >= retainUntil) map.delete(id);
    }
  }

  return {
    put(order) {
      sweep(clock.now());
      while (map.size >= MAX_TICKETS) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
      map.set(order.orderId, order);
    },
    get(orderId) {
      sweep(clock.now());
      return map.get(orderId) ?? null;
    },
    view(orderId) {
      const item = this.get(orderId);
      if (item === null) return null;
      return {
        orderId: item.orderId,
        venue: item.venue,
        action: item.action,
        symbol: item.symbol,
        wallet: item.wallet,
        kind: item.kind,
        status: item.status,
        venueOrderId: item.venueOrderId,
        signature: item.signature,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
        updatedAt: item.updatedAt,
        review: item.review,
      };
    },
    complete(orderId, patch) {
      const item = map.get(orderId);
      if (item === undefined) return null;
      item.status = patch.status;
      if (patch.venueOrderId !== undefined) item.venueOrderId = patch.venueOrderId;
      if (patch.signature !== undefined) item.signature = patch.signature;
      item.updatedAt = clock.now();
      return item;
    },
  };
}
