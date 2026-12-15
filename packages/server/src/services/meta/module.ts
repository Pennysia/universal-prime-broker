import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { MetaInfo } from "../../apis";
import type { Route } from "../../http/types";
import type { RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import type { AppModule, ModuleContext } from "../../module";
import { balancesRoute } from "./balances";
import { createJupiterStatsLoader } from "./jupiter-stats";
import { marketRoute } from "./market";
import { createRentBook } from "./rent";
import { tokensRoute } from "./tokens";
import { ASSUMPTIONS, capabilities, planView, providerViews } from "./view";
import { wire } from "./wire";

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

export interface MetaModuleOptions {
  /** Optional live operator config syncing pausedSources, ordersPaused, and maintenanceBanner. */
  readonly runtimeConfig?: Pick<RuntimeAdminConfig, "getRules">;
}

/** GET /api/v1/meta and /api/v1/tokens. */
export function createMetaModule(options: MetaModuleOptions = {}): AppModule<"meta"> {
  return {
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

      const currentOps = () => {
        const rules = options.runtimeConfig?.getRules();
        if (rules === undefined) return null;
        return {
          pausedSet: new Set<string>(rules.pausedSources),
          ops: {
            ordersPaused: rules.ordersPaused,
            perpsEnabled: rules.perpsEnabled,
            verifiedTokensOnlyDefault: rules.verifiedTokensOnlyDefault,
            maintenanceBanner: rules.maintenanceBanner,
          },
        };
      };

      const info = (): MetaInfo => {
        const plan = ctx.coingecko.plan();
        const { sender, secondCandles } = capabilities({ ordersWired: false, senderOn, plan });
        const live = currentOps();
        return {
          plan,
          providers: providerViews(ctx.providers, live?.pausedSet),
          capabilities: { sender, secondCandles },
          attribution: ctx.coingecko.attribution(ATTRIBUTED_SOURCES),
        };
      };

      const view = (): MetaView => {
        const plan = ctx.coingecko.plan();
        const live = currentOps();
        return {
          plan: planView(plan),
          capabilities: capabilities({ ordersWired: ordersWired(ctx), senderOn, plan }),
          providers: providerViews(ctx.providers, live?.pausedSet),
          attribution: ctx.coingecko.attribution(ATTRIBUTED_SOURCES),
          rent: rent.now(),
          assumptions: ASSUMPTIONS,
          ...(live === null ? {} : { ops: live.ops }),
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
        routes: [
          metaRoute,
          tokensRoute(REVIEWED_TOKENS),
          marketRoute({
            coingecko: ctx.coingecko,
            cache: ctx.cache,
            clock: ctx.clock,
            tokens: REVIEWED_TOKENS,
            loadJupiterStats: createJupiterStatsLoader({
              fetch: (input, init) => globalThis.fetch(input, init),
              apiKey: ctx.config.providers.jupiter?.key ?? null,
              timers: ctx.timers,
            }),
          }),
          balancesRoute({
            rpc: ctx.rpc,
            clock: ctx.clock,
            tokens: REVIEWED_TOKENS,
          }),
        ],
        api: { meta: info },
        // Not awaited: boot never waits on the RPC; meta shows null rent until the read lands.
        start: async () => {
          void rent.refresh();
        },
      };
    },
  };
}

export const metaModule: AppModule<"meta"> = createMetaModule();
