import { encode } from "@upb/core/contract/codec";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import type { WireSchema } from "@upb/core/contract/primitives";
import type { MetaInfo } from "../../apis";
import type { Route } from "../../http/types";
import type { AppModule, ModuleContext } from "../../module";
import { createRentBook } from "./rent";
import { ASSUMPTIONS, capabilities, planView, providerViews } from "./view";

/** Every source whose attribution line the web may need for the values it shows. */
const ATTRIBUTED_SOURCES = ["coingecko", "geckoterminal"] as const;

/**
 * True when the orders service answers. Its scaffold stub throws on every call, and a real
 * one with no store wired fails closed, so a harmless read of an id that cannot exist tells
 * the two apart without a flag anyone could forget to set.
 */
function ordersWired(ctx: ModuleContext): boolean {
  try {
    ctx.services.get("orders").get("meta-probe");
    return true;
  } catch {
    return false;
  }
}

/** A value checked against its wire schema (an encode failure is a 500, never sent). */
export function wire<T>(schema: WireSchema<T>, value: T): unknown {
  return JSON.parse(encode(schema, value));
}

/** GET /api/v1/meta and /api/v1/tokens. */
export const metaModule: AppModule<"meta"> = {
  id: "meta",
  create(ctx) {
    const rent = createRentBook({
      rpc: ctx.rpc,
      cache: ctx.cache,
      clock: ctx.clock,
      log: ctx.log,
      name: "meta.rent",
    });
    const senderOn = ctx.config.solana.senderUrl !== null;

    const info = (): MetaInfo => {
      const plan = ctx.coingecko.plan();
      const { sender, secondCandles } = capabilities({ ordersWired: false, senderOn, plan });
      return {
        plan,
        providers: providerViews(ctx.providers),
        capabilities: { sender, secondCandles },
        attribution: ctx.coingecko.attribution(ATTRIBUTED_SOURCES),
      };
    };

    const view = (): MetaView => {
      const plan = ctx.coingecko.plan();
      return {
        plan: planView(plan),
        capabilities: capabilities({ ordersWired: ordersWired(ctx), senderOn, plan }),
        providers: providerViews(ctx.providers),
        attribution: ctx.coingecko.attribution(ATTRIBUTED_SOURCES),
        rent: rent.now(),
        assumptions: ASSUMPTIONS,
      };
    };

    const metaRoute: Route<unknown, unknown, unknown> = {
      method: "GET",
      path: "/api/v1/meta",
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      cache: { maxAgeS: 10, swrS: 50 },
      deadlineMs: 1000,
      handler: async () => wire(MetaViewSchema, view()),
    };

    return {
      routes: [metaRoute],
      api: { meta: info },
      // Not awaited: boot never waits on the RPC; meta shows null rent until the read lands.
      start: async () => {
        void rent.refresh();
      },
    };
  },
};
