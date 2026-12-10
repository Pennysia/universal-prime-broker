/**
 * The shareable order page (design 6.1): ids, paths, and when to read the order again. Reading
 * an order never writes and never calls the chain, so the page polls only while there is
 * something left to see: the order in flight, or its receipt missing or pending.
 */
import type { OrderView } from "@upb/core/model/order";
import { RECEIPT_POLL, receiptOutstanding } from "./order-runner";

/** An order id as the server makes them: base64url, 16..64 characters. */
export function isOrderId(text: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(text);
}

export function orderPath(orderId: string): string {
  return `/order/${encodeURIComponent(orderId)}`;
}

/** Between reads while the order is still in flight. */
export const IN_FLIGHT_MS = 2_000;

/** The wait before reading `order` again, or null when nothing more will change. */
export function nextOrderRead(order: OrderView): number | null {
  switch (order.state) {
    case "built":
    case "submitting":
    case "submitted":
      return IN_FLIGHT_MS;
    case "landed":
      if (!receiptOutstanding(order)) return null;
      return order.receipt === null ? RECEIPT_POLL.missingMs : RECEIPT_POLL.pendingMs;
    case "failed":
    case "expired":
      return null;
  }
}
