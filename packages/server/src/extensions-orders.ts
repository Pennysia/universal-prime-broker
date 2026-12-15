/** Per-wallet order indexing and execution delivery tracking wrapper around OrderStore. */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { OrderStore, StoredOrder } from "./apis";
import { createDeliveryTracker, type DeliveryTracker } from "./services/account/delivery";
import { viewOf } from "./services/orders/view";

const MAX_ORDERS_PER_WALLET = 200;

export interface ObservedOrders {
  readonly store: OrderStore;
  readonly delivery: DeliveryTracker;
  readonly ordersForWallet: (wallet: Wallet, now: UnixMs) => readonly OrderView[];
  readonly totalOrders: () => number;
}

/** Wraps OrderStore to index per-wallet orders and record execution delivery accuracy. */
export function observeOrderStore(inner: OrderStore): ObservedOrders {
  const delivery = createDeliveryTracker();
  const byWallet = new Map<Wallet, Map<string, StoredOrder>>();
  const seenOrderIds = new Set<string>();
  const recorded = new Set<string>();

  const index = (order: StoredOrder) => {
    seenOrderIds.add(order.id);
    const bucket = byWallet.get(order.taker) ?? new Map<string, StoredOrder>();
    byWallet.set(order.taker, bucket);
    bucket.set(order.id, order);
    if (bucket.size > MAX_ORDERS_PER_WALLET) {
      const oldest = bucket.keys().next().value;
      if (oldest !== undefined) bucket.delete(oldest);
    }
    if (order.state === "landed" && order.receipt !== null && !recorded.has(order.id)) {
      recorded.add(order.id);
      const quoted = order.offer.out.raw;
      const minOut = order.terms.minOut.raw;
      const slippageBps =
        quoted > 0n && quoted >= minOut ? Number(((quoted - minOut) * 10_000n) / quoted) : 0;
      delivery.record({
        provider: order.offer.provider,
        quotedOutRaw: quoted,
        landedOutRaw: order.receipt.row.stages.landed,
        slippageBps,
        landedAt: order.settledAt ?? order.createdAt,
        sellMint: order.offer.sell.mint,
        buyMint: order.offer.out.mint,
      });
    }
  };

  const store: OrderStore = {
    put(order) {
      inner.put(order);
      index(order);
    },
    get: (id) => inner.get(id),
    findBySignature: (sig) => inner.findBySignature(sig),
    claimSubmit(id, now, signature, signedWire) {
      const res = inner.claimSubmit(id, now, signature, signedWire);
      if (res.ok) index(res.order);
      return res;
    },
    update(id, change) {
      const updated = inner.update(id, change);
      if (updated !== null) index(updated);
      return updated;
    },
    inFlight: () => inner.inFlight(),
  };

  return {
    store,
    delivery,
    totalOrders: () => seenOrderIds.size,
    ordersForWallet(wallet, now) {
      return [...(byWallet.get(wallet)?.values() ?? [])]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((order) => viewOf(order, now));
    },
  };
}
