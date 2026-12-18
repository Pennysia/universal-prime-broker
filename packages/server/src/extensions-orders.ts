/** Per-wallet order indexing and execution delivery tracking wrapper around OrderStore. */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { OrderStore, StoredOrder } from "./apis";
import { createDeliveryTracker, type DeliveryTracker } from "./services/account/delivery";
import { viewOf } from "./services/orders/view";

const MAX_ORDERS_PER_WALLET = 200;
const MAX_TRACKED_WALLETS = 2_000;
const MAX_SEEN_ORDERS = 20_000;

export interface ObservedOrders {
  readonly store: OrderStore;
  readonly delivery: DeliveryTracker;
  readonly ordersForWallet: (wallet: Wallet, now: UnixMs) => readonly OrderView[];
  readonly totalOrders: () => number;
}

/** Wraps OrderStore to index per-wallet orders and record execution delivery accuracy. */
export function observeOrderStore(
  inner: OrderStore & { readonly all?: () => readonly StoredOrder[] },
): ObservedOrders {
  const delivery = createDeliveryTracker();
  const byWallet = new Map<Wallet, Map<string, StoredOrder>>();
  const seenOrderIds = new Set<string>();
  const recorded = new Set<string>();
  let totalSeen = 0;

  const index = (order: StoredOrder) => {
    if (!seenOrderIds.has(order.id)) {
      totalSeen += 1;
      if (seenOrderIds.size >= MAX_SEEN_ORDERS) {
        const oldestSeen = seenOrderIds.values().next().value;
        if (oldestSeen !== undefined) seenOrderIds.delete(oldestSeen);
      }
      seenOrderIds.add(order.id);
    }
    const existingBucket = byWallet.get(order.taker);
    if (existingBucket !== undefined) {
      byWallet.delete(order.taker);
      byWallet.set(order.taker, existingBucket);
    } else {
      if (byWallet.size >= MAX_TRACKED_WALLETS) {
        const oldestWallet = byWallet.keys().next().value;
        if (oldestWallet !== undefined) byWallet.delete(oldestWallet);
      }
      byWallet.set(order.taker, new Map<string, StoredOrder>());
    }
    const bucket = byWallet.get(order.taker);
    if (bucket !== undefined) {
      bucket.set(order.id, order);
      if (bucket.size > MAX_ORDERS_PER_WALLET) {
        const oldest = bucket.keys().next().value;
        if (oldest !== undefined) bucket.delete(oldest);
      }
    }
    if (order.state === "landed" && order.receipt !== null && !recorded.has(order.id)) {
      if (recorded.size >= MAX_SEEN_ORDERS) {
        const oldestRec = recorded.values().next().value;
        if (oldestRec !== undefined) recorded.delete(oldestRec);
      }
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

  // Hydrate persisted orders from DurableOrderStore on boot so restarts keep portfolio history.
  if (typeof inner.all === "function") {
    for (const order of inner.all()) index(order);
  }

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
    totalOrders: () => totalSeen,
    ordersForWallet(wallet, now) {
      return [...(byWallet.get(wallet)?.values() ?? [])]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((order) => viewOf(order, now));
    },
  };
}
