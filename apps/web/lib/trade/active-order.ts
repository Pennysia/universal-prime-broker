/**
 * Session-scoped persistence for an in-flight order id so a page reload while submitting or
 * confirming (or after an inconclusive confirm poll) can link straight to /order/[id].
 */
import { isOrderId } from "./order-page";
import type { OrderEvent } from "./run-order";

export const ACTIVE_ORDER_KEY = "upb.activeOrderId";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readActiveOrderId(storage: StorageLike | null = browserStorage()): string | null {
  if (storage === null) return null;
  try {
    const stored = storage.getItem(ACTIVE_ORDER_KEY);
    return stored !== null && isOrderId(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function writeActiveOrderId(
  orderId: string | null,
  storage: StorageLike | null = browserStorage(),
): void {
  if (storage === null) return;
  try {
    if (orderId === null) storage.removeItem(ACTIVE_ORDER_KEY);
    else if (isOrderId(orderId)) storage.setItem(ACTIVE_ORDER_KEY, orderId);
  } catch {
    // Storage refused (private mode or sandbox): continue without persistence.
  }
}

/** Clears the persisted order id only if it still points to `orderId`. */
export function clearActiveOrderIdIf(
  orderId: string,
  storage: StorageLike | null = browserStorage(),
): void {
  if (readActiveOrderId(storage) === orderId) writeActiveOrderId(null, storage);
}

/**
 * What an order event implies for session persistence:
 * - string: persist this orderId (in-flight or unknown outcome)
 * - null: clear persistence (settled or definitely not sent)
 * - undefined: leave storage untouched (building or signing)
 */
export function activeOrderIdForEvent(event: OrderEvent): string | null | undefined {
  if (event.phase === "submitting" || event.phase === "confirming") {
    return event.ticket.orderId;
  }
  if (event.phase === "done") return null;
  if (event.phase === "failed") {
    return event.sent === "unknown" && event.ticket !== null ? event.ticket.orderId : null;
  }
  return undefined;
}
