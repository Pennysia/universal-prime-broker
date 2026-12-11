/**
 * The orders module: build, submit, settle and receipts. create() is pure wiring with no I/O;
 * the rent of token accounts is read from the chain on first use and cached.
 */
import type { Lamports } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { createSender } from "@upb/solana/send/sender";
import type { AppModule, ModuleContext } from "../../module";
import { createOrdersApi } from "./api";
import { buildOrder } from "./build/order";
import { createContextBook } from "./context";
import { createReceiptQueue } from "./receipts";
import { buildRoute, submitRoute, viewRoute } from "./routes";
import { createSettler } from "./settler";
import { submitOrder } from "./submit/submit";
import { viewOf } from "./view";

export interface OrdersModuleOptions {
  /** The fetch provider builds (and Sender) call through. */
  fetch: FetchFn;
  /** Optional cap on retained build contexts (default MAX_CONTEXTS). */
  maxContexts?: number;
}

/** Rent never changes in practice: read once per size, kept 6 h, served stale up to 18 h. */
function rentReader(ctx: ModuleContext): (size: number) => Promise<Lamports> {
  const cache = ctx.cache.create<Lamports>("orders.rent", {
    freshMs: 6 * 60 * 60 * 1000,
    staleMs: 18 * 60 * 60 * 1000,
    maxEntries: 4,
  });
  return (size) => cache.get(String(size), () => ctx.rpc.getMinimumBalanceForRentExemption(size));
}

export function createOrdersModule(options: OrdersModuleOptions): AppModule<"orders"> {
  return {
    id: "orders",
    create(ctx) {
      const contexts = createContextBook({
        clock: ctx.clock,
        store: ctx.stores.orders,
        ...(options.maxContexts === undefined ? {} : { maxEntries: options.maxContexts }),
      });
      const rent = rentReader(ctx);
      const senderUrl = ctx.config.solana.senderUrl;
      const sender =
        senderUrl === null
          ? null
          : createSender({
              url: senderUrl,
              fetch: options.fetch,
              clock: ctx.clock,
              timers: ctx.timers,
              log: ctx.log,
            });
      const build = buildRoute(
        (body, signal, now) =>
          buildOrder(
            {
              quote: () => ctx.services.get("quote"),
              providers: ctx.providers,
              rpc: ctx.rpc,
              fetch: options.fetch,
              clock: ctx.clock,
              log: ctx.log,
              random: ctx.random,
              senderOn: sender !== null,
              rent,
              store: ctx.stores.orders,
              contexts,
            },
            body,
            { signal, now },
          ),
        { store: ctx.stores.orders },
      );
      const receipts = createReceiptQueue({
        rpc: ctx.rpc,
        coingecko: ctx.coingecko,
        store: ctx.stores.orders,
        clock: ctx.clock,
        log: ctx.log,
      });
      const settler = createSettler({
        store: ctx.stores.orders,
        rpc: ctx.rpc,
        sender,
        programAt: (id) => contexts.programAt(id),
        clock: ctx.clock,
        timers: ctx.timers,
        log: ctx.log,
        onLanded: (order) => receipts.landed(order),
        work: receipts,
      });
      const submit = submitRoute(
        async (id, signed, now, signal) => {
          const order = await submitOrder(
            {
              store: ctx.stores.orders,
              contexts,
              rpc: ctx.rpc,
              sender,
              clock: ctx.clock,
              log: ctx.log,
              onSent: () => settler.wake(),
            },
            id,
            signed,
            signal,
          );
          return viewOf(order, now);
        },
        { store: ctx.stores.orders },
      );
      const api = createOrdersApi({ store: ctx.stores.orders, clock: ctx.clock });
      const read = viewRoute((id) => api.get(id));
      return {
        routes: [build, submit, read],
        stop: () => settler.stop(),
        api,
      };
    },
  };
}

/**
 * The module as MODULES lists it. ModuleContext carries no fetch yet (asked of the lead), so
 * provider builds and Sender call the runtime's fetch, looked up per call; tests use
 * createOrdersModule with a fake fetch.
 */
export const ordersModule: AppModule<"orders"> = createOrdersModule({
  fetch: (input, init) => globalThis.fetch(input, init),
});
