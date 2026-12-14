/**
 * The read-only view of an order (contract OrderView). Pure: reading never writes and never
 * calls the chain. A built order whose ticket has expired is shown as expired; the store is
 * not changed by looking at it.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { StoredOrder } from "../../apis";

export function viewOf(order: StoredOrder, now: UnixMs): OrderView {
  const state = order.state === "built" && now >= order.expiresAt ? "expired" : order.state;
  return {
    orderId: order.id,
    state,
    taker: order.taker,
    provider: order.offer.provider,
    offerId: order.offer.id,
    terms: order.terms,
    checks: order.checks,
    signature: order.signature,
    failure: order.failure,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    settledAt: order.settledAt,
    expiresAt: order.expiresAt,
    receipt: order.receipt,
    ...(order.settlement !== undefined ? { settlement: order.settlement } : {}),
  };
}
