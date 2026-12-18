/**
 * The orders module: build, submit, settle and receipts. create() is pure wiring with no I/O;
 * the rent of token accounts is read from the chain on first use and cached.
 */
import type { FetchFn } from "@upb/core/model/runtime";
import { createSanctumGateway } from "@upb/solana/send/gateway";
import { createSender } from "@upb/solana/send/sender";
import { WalletDailyTracker } from "../../infra/ops/controls";
import { createRuntimeAdminConfig, type RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import type { AppModule } from "../../module";
import { createOrdersApi } from "./api";
import { createLegResolver } from "./build/mint-leg";
import { buildOrder } from "./build/order";
import { createBlockhashCache, createRentCache } from "./build/rpc-cache";
import { createContextBook } from "./context";
import { createSpotDcaRoutes } from "./dca-routes";
import { createSpotLimitRoutes } from "./limit-routes";
import { createReceiptQueue } from "./receipts";
import { buildRoute, bundleSubmitRoute, submitRoute, viewRoute } from "./routes";
import { attachReceiptPoolShare, createScorecardCache } from "./scorecard";
import { createSettler } from "./settler";
import { submitOrderBundle } from "./submit/bundle-submit";
import { submitOrder } from "./submit/submit";
import { viewOf } from "./view";

export interface OrdersModuleOptions {
  /** The fetch provider builds (and Sender) call through. */
  fetch: FetchFn;
  /** Optional cap on retained build contexts (default MAX_CONTEXTS). */
  maxContexts?: number;
  /** Optional live operator config enforcing pause, source, USD caps, fee & slippage rules. */
  runtimeConfig?: Pick<RuntimeAdminConfig, "getRules" | "toOperatorControls">;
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
      const rent = createRentCache(ctx.rpc, ctx.clock);
      const latestBlockhash = createBlockhashCache(ctx.rpc, ctx.clock);
      const resolveLeg = createLegResolver(ctx.rpc, ctx.clock);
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
      const gatewayUrl = ctx.config.solana.sanctumGatewayUrl ?? null;
      const gateway =
        gatewayUrl === null
          ? null
          : createSanctumGateway({
              url: gatewayUrl,
              apiKey: ctx.config.solana.sanctumGatewayApiKey ?? null,
              fetch: options.fetch,
            });
      const liveConfig =
        options.runtimeConfig ?? createRuntimeAdminConfig(ctx.config, { persistPath: null });
      const walletTracker = new WalletDailyTracker();
      const isOrdersPaused = () => liveConfig.getRules().ordersPaused;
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
              latestBlockhash,
              resolveLeg,
              store: ctx.stores.orders,
              contexts,
              runtimeConfig: liveConfig,
              walletTracker,
            },
            body,
            { signal, now },
          ),
        { store: ctx.stores.orders, isOrdersPaused },
      );
      const scorecards = createScorecardCache(ctx.clock);
      const receipts = createReceiptQueue({
        rpc: ctx.rpc,
        coingecko: ctx.coingecko,
        store: ctx.stores.orders,
        clock: ctx.clock,
        log: ctx.log,
        scorecards,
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
              gateway,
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
        { store: ctx.stores.orders, isOrdersPaused },
      );
      const bundleSubmit = bundleSubmitRoute(
        async (items, now, signal) => {
          const res = await submitOrderBundle(
            {
              store: ctx.stores.orders,
              contexts,
              rpc: ctx.rpc,
              sender,
              gateway,
              clock: ctx.clock,
              log: ctx.log,
              onSent: () => settler.wake(),
            },
            items,
            signal,
          );
          return {
            atomic: res.atomic,
            bundleId: res.bundleId,
            orders: res.orders.map((order) => viewOf(order, now)),
          };
        },
        { store: ctx.stores.orders, isOrdersPaused },
      );
      const limitRoutes = createSpotLimitRoutes({
        fetchFn: options.fetch,
        rpc: ctx.rpc,
        clock: ctx.clock,
        log: ctx.log,
        random: ctx.random,
        apiKey: ctx.config.providers.jupiter?.key ?? null,
        isOrdersPaused,
      });
      const dcaRoutes = createSpotDcaRoutes({
        fetchFn: options.fetch,
        rpc: ctx.rpc,
        clock: ctx.clock,
        log: ctx.log,
        random: ctx.random,
        apiKey: ctx.config.providers.jupiter?.key ?? null,
        isOrdersPaused,
      });
      const api = createOrdersApi({ store: ctx.stores.orders, clock: ctx.clock });
      const read = viewRoute((id) => {
        const view = api.get(id);
        return view === null ? null : attachReceiptPoolShare(view, scorecards.get(id));
      });
      return {
        routes: [build, bundleSubmit, ...limitRoutes, ...dcaRoutes, submit, read],
        start: async () => {
          if (ctx.stores.orders.inFlight().length > 0) settler.wake();
        },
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
