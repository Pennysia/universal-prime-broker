/**
 * Account, portfolio, order history CSV, delivery accuracy, and sign-only withdraw routes.
 * Every route declares `access: "public"` and validates all parameters strictly.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { Mint, TokenInfo, UnixMs, Wallet } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import type { ProviderId } from "@upb/core/model/offer";
import type { OrderView } from "@upb/core/model/order";
import type { Clock, FetchFn } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { Sender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { RandomFn, SwrCacheFactory } from "../../module";
import { ordersToCsv, ordersToKoinlyCsv } from "./csv";
import type { DeliveryTracker } from "./delivery";
import { createFinancingRoute } from "./kamino-financing";
import { buildPortfolioView, type MarketPriceQuote } from "./portfolio";
import { createPortfolioRiskRoute, type PerpHedgeMarketQuote } from "./portfolio-risk";
import { createReclaimRoutes } from "./reclaim";
import {
  DELIVERY_QUERY_SCHEMA,
  ORDERS_QUERY_SCHEMA,
  parseWalletParam,
  WITHDRAW_BUILD_SCHEMA,
  WITHDRAW_SUBMIT_SCHEMA,
} from "./schemas";
import { createWithdrawTicketStore, type WithdrawTicketStore } from "./ticket-store";
import { createWalletIntelRoute } from "./wallet-intel";
import { createWatchlistRoutes, WatchlistStore } from "./watchlist";
import {
  buildWithdrawTicket,
  submitWithdrawTicket,
  type WithdrawBuildInput,
  type WithdrawSubmitInput,
} from "./withdraw";

export type { MarketPriceQuote, PortfolioHolding, PortfolioView } from "./portfolio";
export type { PerpHedgeMarketQuote, PortfolioRiskResponse } from "./portfolio-risk";
export type { WalletIntelResponse } from "./wallet-intel";

export interface AccountDeps {
  readonly rpc: Pick<
    Rpc,
    | "getLatestBlockhash"
    | "getMultipleAccounts"
    | "getMinimumBalanceForRentExemption"
    | "simulateTransaction"
    | "sendTransaction"
  >;
  readonly sender?: Sender | null;
  readonly clock: Clock;
  readonly random: RandomFn;
  readonly tokens?: readonly TokenInfo[];
  readonly getMarketPrices: (
    mints: readonly Mint[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<Mint, MarketPriceQuote>>;
  readonly getWalletOrders: (wallet: Wallet) => readonly OrderView[];
  readonly delivery: DeliveryTracker;
  readonly tickets?: WithdrawTicketStore;
  readonly withdrawTtlMs?: number;
  readonly maxPriceAgeMs?: number;
  readonly coingecko?: Partial<
    Pick<
      CoinGeckoExtras,
      | "solanaWalletPnl"
      | "solanaWalletBalances"
      | "solanaWalletTransfers"
      | "coinSupplyBreakdown"
      | "solanaTokenInfo"
      | "solanaPlatformIndex"
    >
  >;
  readonly cache?: SwrCacheFactory;
  readonly fetch?: FetchFn;
  readonly listPerpMarkets?: (signal: AbortSignal) => Promise<readonly PerpHedgeMarketQuote[]>;
  readonly watchlistPersistPath?: string | null;
}

export function createAccountRoutes(deps: AccountDeps): readonly AnyRoute[] {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const tickets = deps.tickets ?? createWithdrawTicketStore();
  const maxPriceAgeMs = deps.maxPriceAgeMs ?? MAX_AGE_MS.shopDisplay;

  const portfolioRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: "/api/v1/portfolio/:wallet",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const owner = parseWalletParam(ctx.params["wallet"]);
      if (owner === null) return errorOf("bad_request", { reason: "invalid_wallet" });
      const view = await buildPortfolioView({
        owner,
        rpc: deps.rpc,
        tokens,
        getMarketPrices: deps.getMarketPrices,
        getWalletOrders: deps.getWalletOrders,
        now: deps.clock.now(),
        maxPriceAgeMs,
        signal: ctx.signal,
      });
      return json(view, 200, "no-store");
    },
  };

  const ordersRoute: Route<
    { limit: number; offset: number; format: "json" | "csv" | "koinly" },
    unknown,
    Response
  > = {
    method: "GET",
    path: "/api/v1/portfolio/:wallet/orders",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: ORDERS_QUERY_SCHEMA,
    cache: "no-store",
    deadlineMs: 3_000,
    async handler(ctx) {
      const owner = parseWalletParam(ctx.params["wallet"]);
      if (owner === null) return errorOf("bad_request", { reason: "invalid_wallet" });
      const all = deps.getWalletOrders(owner);
      const { limit, offset, format } = ctx.query;
      const page = all.slice(offset, offset + limit);
      if (format === "csv" || format === "koinly") {
        const csv = format === "koinly" ? ordersToKoinlyCsv(page) : ordersToCsv(page);
        const name = format === "koinly" ? `pennysia-koinly-${owner}.csv` : `orders-${owner}.csv`;
        return new Response(csv, {
          status: 200,
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="${name}"`,
            "cache-control": "no-store",
          },
        });
      }
      return json(
        {
          wallet: owner,
          total: all.length,
          limit,
          offset,
          hasMore: offset + page.length < all.length,
          orders: page,
        },
        200,
        "no-store",
      );
    },
  };

  const deliveryRoute: Route<{ provider?: ProviderId; sinceMs?: UnixMs }, unknown, Response> = {
    method: "GET",
    path: "/api/v1/delivery",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: DELIVERY_QUERY_SCHEMA,
    cache: { maxAgeS: 30, swrS: 60 },
    deadlineMs: 2_000,
    async handler(ctx) {
      return json(deps.delivery.summary(ctx.query), 200, { maxAgeS: 30, swrS: 60 });
    },
  };

  const withdrawBuildRoute: Route<unknown, WithdrawBuildInput, Response> = {
    method: "POST",
    path: "/api/v1/withdraw/build",
    access: "public",
    limit: { perClient: { perMinute: 10, burst: 5 }, global: { concurrency: 4 } },
    body: { schema: WITHDRAW_BUILD_SCHEMA, maxBytes: 2_048 },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const result = await buildWithdrawTicket(
        {
          rpc: deps.rpc,
          random: deps.random,
          tickets,
          ...(deps.withdrawTtlMs !== undefined ? { ttlMs: deps.withdrawTtlMs } : {}),
        },
        ctx.body,
        deps.clock.now(),
      );
      return json(result, 200, "no-store");
    },
  };

  const withdrawSubmitRoute: Route<unknown, WithdrawSubmitInput, Response> = {
    method: "POST",
    path: "/api/v1/withdraw/submit",
    access: "public",
    limit: { perClient: { perMinute: 10, burst: 5 }, global: { concurrency: 4 } },
    body: { schema: WITHDRAW_SUBMIT_SCHEMA, maxBytes: 4_096 },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const result = await submitWithdrawTicket(
        { rpc: deps.rpc, sender: deps.sender ?? null, tickets },
        ctx.body,
        deps.clock.now(),
      );
      return json(result, 200, "no-store");
    },
  };

  const walletIntelRoute = createWalletIntelRoute({
    ...(deps.coingecko !== undefined ? { coingecko: deps.coingecko } : {}),
    ...(deps.cache !== undefined ? { cache: deps.cache } : {}),
    clock: deps.clock,
    tokens,
  });

  const loadPortfolio = (owner: Wallet, signal: AbortSignal) =>
    buildPortfolioView({
      owner,
      rpc: deps.rpc,
      tokens,
      getMarketPrices: deps.getMarketPrices,
      getWalletOrders: deps.getWalletOrders,
      now: deps.clock.now(),
      maxPriceAgeMs,
      signal,
    });

  const portfolioRiskRoute = createPortfolioRiskRoute({
    clock: deps.clock,
    tokens,
    ...(deps.coingecko !== undefined ? { coingecko: deps.coingecko } : {}),
    ...(deps.cache !== undefined ? { cache: deps.cache } : {}),
    ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
    ...(deps.listPerpMarkets !== undefined ? { listPerpMarkets: deps.listPerpMarkets } : {}),
    loadPortfolio,
  });

  const financingRoute = createFinancingRoute({
    clock: deps.clock,
    ...(deps.fetch !== undefined ? { fetchFn: deps.fetch } : {}),
    ...(deps.cache !== undefined ? { cache: deps.cache } : {}),
    loadPortfolio,
  });

  const reclaimRoutes = createReclaimRoutes({
    rpc: deps.rpc,
    ...(deps.sender !== undefined ? { sender: deps.sender } : {}),
    clock: deps.clock,
    random: deps.random,
    tokens,
  });

  const watchlistRoutes = createWatchlistRoutes({
    store: new WatchlistStore(deps.watchlistPersistPath),
    clock: deps.clock,
  });

  return [
    portfolioRoute,
    ordersRoute,
    deliveryRoute,
    withdrawBuildRoute,
    withdrawSubmitRoute,
    walletIntelRoute,
    portfolioRiskRoute,
    financingRoute,
    ...watchlistRoutes,
    ...reclaimRoutes,
  ];
}
