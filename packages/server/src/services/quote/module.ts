import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { ADMIN_MAX_SLIPPAGE_BPS } from "@upb/core/contract/admin";
import { encode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { FetchFn } from "@upb/core/model/runtime";
import { errorOf } from "../../http/respond";
import type { Route } from "../../http/types";
import type { RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import { createRateLimiter } from "../../infra/rate-limit";
import type { AppModule } from "../../module";
import { createRentBook } from "./rent";
import { QUOTE_QUERY } from "./request";
import { createQuoteService } from "./service";
import { createTokenResolver } from "./token-resolver";

export const QUOTE_GLOBAL_LIMIT = { perMinute: 240, concurrency: 20 } as const;
export const QUOTE_WALLET_LIMIT = { perMinute: 90, burst: 25 } as const;

export interface QuoteModuleOptions {
  /** The fetch providers call through. */
  fetch: FetchFn;
  /** Optional live operator config enforcing pausedSources and maxSlippageBps. */
  runtimeConfig?: Pick<RuntimeAdminConfig, "getRules">;
}

/** GET /api/v1/quote, the quote cache and the API orders uses. */
export function createQuoteModule(options: QuoteModuleOptions): AppModule<"quote"> {
  return {
    id: "quote",
    create(ctx) {
      const rent = createRentBook({
        rpc: ctx.rpc,
        cache: ctx.cache,
        clock: ctx.clock,
        log: ctx.log,
        name: "quote.rent",
      });
      const resolver = createTokenResolver({
        rpc: ctx.rpc,
        coingecko: ctx.coingecko as CoinGecko & Partial<CoinGeckoExtras>,
        clock: ctx.clock,
      });
      const staticRules = {
        pausedSources: [...ctx.config.extensions.ops.pausedSources],
        maxSlippageBps: ADMIN_MAX_SLIPPAGE_BPS,
      };
      const service = createQuoteService({
        fetch: options.fetch,
        clock: ctx.clock,
        log: ctx.log,
        timers: ctx.timers,
        random: ctx.random,
        providers: ctx.providers,
        coingecko: ctx.coingecko,
        rent,
        senderOn: ctx.config.solana.senderUrl !== null,
        resolveToken: (m) => resolver.resolve(m),
        getRules: () => options.runtimeConfig?.getRules() ?? staticRules,
      });
      const walletLimiter = createRateLimiter({ clock: ctx.clock });

      const quoteRoute: Route<QuoteRequest, unknown, unknown> = {
        method: "GET",
        path: "/api/v1/quote",
        access: "public",
        limit: {
          perClient: { perMinute: 90, burst: 25 },
          global: QUOTE_GLOBAL_LIMIT,
        },
        query: QUOTE_QUERY,
        cache: "no-store",
        deadlineMs: 3500,
        // Sent as the contract reads it: no field exists for provider payloads.
        handler: async (c) => {
          if (c.query.taker !== null) {
            const taken = walletLimiter.take(c.query.taker, QUOTE_WALLET_LIMIT, "quote:wallet");
            if (!taken.ok) {
              return errorOf(
                "rate_limited",
                { scope: "wallet" },
                { "retry-after": String(taken.retryAfterS ?? 1) },
              );
            }
          }
          return JSON.parse(encode(QuoteBookSchema, await service.quote(c.query, c.signal)));
        },
      };

      return {
        routes: [quoteRoute],
        api: service,
        // Not awaited: boot never waits on the RPC; until rent is read, offers omit that line.
        start: async () => {
          void rent.refresh();
        },
        stop: async () => service.clear(),
      };
    },
  };
}

/**
 * The module as MODULES lists it. ModuleContext carries no fetch yet (asked of the lead), so
 * providers call the runtime's fetch, looked up per call; tests use createQuoteModule with a
 * fixture fetch.
 */
export const quoteModule: AppModule<"quote"> = createQuoteModule({
  fetch: (input, init) => globalThis.fetch(input, init),
});
