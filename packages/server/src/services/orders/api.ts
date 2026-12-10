/**
 * What orders offers the other services (OrdersApi): read-only views by id and by signature.
 * Neither ever throws, writes or calls the chain; anything that cannot be one of our ids or
 * signatures is simply not found (the meta service probes `get` with a non-id).
 *
 * For via-UPB report rows: an order found by signature carries its stages (quote-time market,
 * quoted, signed minimum, simulated) in its receipt row once landed. `orderStages` gives them
 * without the landed amount, which the report reads from the chain itself.
 */
import type { OrderStages } from "@upb/core/fill-row";
import type { OrderView } from "@upb/core/model/order";
import type { Clock } from "@upb/core/model/runtime";
import type { OrderStore, OrdersApi } from "../../apis";
import { orderIdOf } from "./request";
import { viewOf } from "./view";

/** base58 for 64 bytes: 87 or 88 characters (shorter only for leading zero bytes). */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,88}$/;

export function createOrdersApi(deps: {
  store: Pick<OrderStore, "get" | "findBySignature">;
  clock: Clock;
}): OrdersApi {
  const { store, clock } = deps;
  return {
    get(orderId) {
      const id = orderIdOf(orderId);
      const order = id === null ? null : store.get(id);
      return order === null ? null : viewOf(order, clock.now());
    },
    findBySignature(signature) {
      if (!SIGNATURE.test(signature)) return null;
      const order = store.findBySignature(signature);
      return order === null ? null : viewOf(order, clock.now());
    },
  };
}

/** The order's stages from its receipt row (null until the receipt is written). */
export function orderStages(view: OrderView): OrderStages | null {
  const stages = view.receipt?.row.stages;
  if (stages === undefined) return null;
  const { quoteMarket, quoted, builtMin, simulated } = stages;
  return { quoteMarket, quoted, builtMin, simulated };
}
