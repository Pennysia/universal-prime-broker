import type { CoinsMegafilterParams } from "@upb/coingecko/endpoints/coins-megafilter";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { createDiscoveryRoutes } from "./discovery-routes";
import {
  COINS_SCREENER_PATH,
  type CoinsScreenerRouteResponse,
  ONCHAIN_CATEGORIES_PATH,
  type OnchainCategoriesRouteResponse,
  POOL_SEARCH_PATH,
  type PoolSearchRouteResponse,
  VERIFIED_MINTS_PATH,
  type VerifiedMintsRouteResponse,
} from "./discovery-types";

const NOW = unixMs(1_797_200_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const UNLISTED_MINT = mint("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr");
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

function setup(opts: { planError?: boolean; failAll?: boolean } = {}) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  let tokenListCalls = 0;
  const searchQueries: string[] = [];
  const coinQueries: CoinsMegafilterParams[] = [];
  const categoryPoolQueries: string[] = [];

  const routes = createDiscoveryRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    coingecko: {
      async solanaTokenList() {
        tokenListCalls += 1;
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        const entries = [
          {
            address: SOL_MINT,
            symbol: "SOL",
            name: "Wrapped SOL",
            decimals: 9,
            logoUrl: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
          },
          {
            address: UNLISTED_MINT,
            symbol: "POPCAT",
            name: "Popcat",
            decimals: 9,
            logoUrl: null,
          },
        ];
        return {
          ok: true,
          value: {
            tokens: entries,
            byMint: new Map(entries.map((e) => [e.address, e])),
            timestamp: NOW,
            observedAt: NOW,
          },
        };
      },
      async solanaSearchPools(q) {
        searchQueries.push(q);
        if (opts.failAll) return { ok: false, reason: "rate_limited", retryAt: null };
        return {
          ok: true,
          value: {
            pools: [
              {
                poolAddress: POOL_ADDR,
                name: "POPCAT / SOL",
                dex: "raydium",
                priceUsd: 0.42,
                change1hPct: 2.1,
                change24hPct: 14.5,
                volume24hUsd: 8_500_000,
                reserveUsd: 2_100_000,
                fdvUsd: 420_000_000,
                marketCapUsd: 410_000_000,
                buys24h: 1200,
                sells24h: 800,
                poolCreatedAt: NOW,
                baseTokenMint: UNLISTED_MINT,
                quoteTokenMint: SOL_MINT,
              },
            ],
            observedAt: NOW,
          },
        };
      },
      async coinsMegafilter(params) {
        coinQueries.push(params ?? {});
        if (opts.planError) return { ok: false, reason: "plan_error", retryAt: null };
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            coins: [
              {
                id: "solana",
                symbol: "SOL",
                name: "Solana",
                logoUrl: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
                priceUsd: 185.5,
                marketCapUsd: 85_000_000_000,
                marketCapRank: 5,
                fdvUsd: 105_000_000_000,
                volume24hUsd: 4_200_000_000,
                change1hPct: 0.8,
                change24hPct: 6.2,
                change7dPct: 12.4,
                circulatingSupply: 460_000_000,
                totalSupply: 580_000_000,
                athUsd: 260,
                athChangePct: -28.6,
                lastUpdated: NOW,
              },
            ],
            observedAt: NOW,
          },
        };
      },
      async onchainCategories() {
        if (opts.planError) return { ok: false, reason: "plan_error", retryAt: null };
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            categories: [
              {
                id: "pump-fun",
                name: "Pump.fun",
                description: "Pump.fun graduated tokens",
                volume24hUsd: 95_000_000,
                reserveUsd: 12_000_000,
                fdvUsd: 400_000_000,
                txCount24h: 120_000,
                volumeChange1hPct: 5.4,
                volumeChange24hPct: 22.1,
              },
            ],
            observedAt: NOW,
          },
        };
      },
      async onchainCategoryPools(catId) {
        categoryPoolQueries.push(catId);
        if (opts.planError) return { ok: false, reason: "plan_error", retryAt: null };
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            categoryId: catId,
            pools: [
              {
                poolAddress: POOL_ADDR,
                name: "SOL / USDC",
                network: "solana",
                dex: "orca",
                priceUsd: 185.2,
                change24hPct: 7.1,
                volume24hUsd: 15_000_000,
                reserveUsd: 5_000_000,
                fdvUsd: 88_000_000_000,
                buys24h: 700,
                sells24h: 300,
                baseTokenMint: SOL_MINT,
              },
              {
                poolAddress: "0x1111111111111111111111111111111111111111",
                name: "ETH / USDC",
                network: "eth",
                dex: "uniswap_v3",
                priceUsd: 3200,
                change24hPct: 2.1,
                volume24hUsd: 25_000_000,
                reserveUsd: 10_000_000,
                fdvUsd: 380_000_000_000,
                buys24h: 500,
                sells24h: 400,
                baseTokenMint: null,
              },
            ],
            observedAt: NOW,
          },
        };
      },
    },
  });

  return {
    app: routeHarness(routes, { clock, log, timers }),
    routes,
    getTokenListCalls: () => tokenListCalls,
    searchQueries,
    coinQueries,
    categoryPoolQueries,
  };
}

describe("CoinGecko discovery & fundamental screener routes", () => {
  it("declares public access on all 4 routes and serves memory-cached verified mints", async () => {
    const { app, routes, getTokenListCalls } = setup();
    for (const r of routes) expect(r.access).toBe("public");
    expect(routes.map((r) => r.path)).toEqual([
      VERIFIED_MINTS_PATH,
      POOL_SEARCH_PATH,
      COINS_SCREENER_PATH,
      ONCHAIN_CATEGORIES_PATH,
    ]);

    const res = await app.fetch(VERIFIED_MINTS_PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as VerifiedMintsRouteResponse;
    expect(body.reason).toBeNull();
    expect(body.totalCount).toBe(2);
    expect(body.mints).toEqual([SOL_MINT, UNLISTED_MINT]);

    // Filter by mints or query hits the in-memory cache with 0 extra upstream calls.
    const filtered = await app.fetch(`${VERIFIED_MINTS_PATH}?mints=${UNLISTED_MINT}`);
    const fBody = (await filtered.json()) as VerifiedMintsRouteResponse;
    expect(fBody.tokens.map((t) => t.symbol)).toEqual(["POPCAT"]);
    expect(getTokenListCalls()).toBe(1);

    const byQ = await app.fetch(`${VERIFIED_MINTS_PATH}?q=pop`);
    const qBody = (await byQ.json()) as VerifiedMintsRouteResponse;
    expect(qBody.tokens.map((t) => t.symbol)).toEqual(["POPCAT"]);
    expect(getTokenListCalls()).toBe(1);

    expect((await app.fetch(`${VERIFIED_MINTS_PATH}?mints=bad-mint`)).status).toBe(400);
    expect((await app.fetch(`${VERIFIED_MINTS_PATH}?limit=0`)).status).toBe(400);
    expect((await app.fetch(`${VERIFIED_MINTS_PATH}?unknown=1`)).status).toBe(400);
  });

  it("validates min 2 chars on pool-search and returns Solana pools with reviewedSymbol", async () => {
    const { app, searchQueries } = setup();
    expect((await app.fetch(POOL_SEARCH_PATH)).status).toBe(400);
    expect((await app.fetch(`${POOL_SEARCH_PATH}?q=a`)).status).toBe(400);
    expect((await app.fetch(`${POOL_SEARCH_PATH}?q=pop&extra=1`)).status).toBe(400);

    const res = await app.fetch(`${POOL_SEARCH_PATH}?q=popcat`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PoolSearchRouteResponse;
    expect(body.reason).toBeNull();
    expect(body.pools).toHaveLength(1);
    expect(body.pools[0]?.baseTokenMint).toBe(UNLISTED_MINT);
    expect(body.pools[0]?.reviewedSymbol).toBeNull();
    expect(searchQueries).toEqual(["popcat"]);
  });

  it("forwards coins-screener filters and enriches onchain-categories pools", async () => {
    const { app, coinQueries, categoryPoolQueries } = setup();

    const cRes = await app.fetch(
      `${COINS_SCREENER_PATH}?category=solana-ecosystem&mcapMin=100000000&fdvMax=200000000000&volMin=10000000&change24hMin=-5&order=volume_desc&page=2&perPage=25`,
    );
    expect(cRes.status).toBe(200);
    const cBody = (await cRes.json()) as CoinsScreenerRouteResponse;
    expect(cBody.reason).toBeNull();
    expect(cBody.tierRequired).toBeNull();
    expect(cBody.coins).toHaveLength(1);
    expect(coinQueries[0]).toEqual({
      category: "solana-ecosystem",
      marketCapUsdMin: 100_000_000,
      fdvUsdMax: 200_000_000_000,
      volume24hUsdMin: 10_000_000,
      priceChange24hMin: -5,
      order: "volume_desc",
      page: 2,
      perPage: 25,
    });

    expect((await app.fetch(`${COINS_SCREENER_PATH}?mcapMin=500&mcapMax=100`)).status).toBe(400);
    expect((await app.fetch(`${COINS_SCREENER_PATH}?order=bad_sort`)).status).toBe(400);
    expect((await app.fetch(`${COINS_SCREENER_PATH}?category=BAD!`)).status).toBe(400);

    const listRes = await app.fetch(ONCHAIN_CATEGORIES_PATH);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as OnchainCategoriesRouteResponse;
    expect(listBody.categoryId).toBeNull();
    expect(listBody.categories.map((c) => c.id)).toEqual(["pump-fun"]);

    const solRes = await app.fetch(`${ONCHAIN_CATEGORIES_PATH}?categoryId=pump-fun&network=solana`);
    expect(solRes.status).toBe(200);
    const solBody = (await solRes.json()) as OnchainCategoriesRouteResponse;
    expect(solBody.categoryId).toBe("pump-fun");
    expect(solBody.pools).toHaveLength(1);
    expect(solBody.pools[0]?.reviewedSymbol).toBe("SOL");
    expect(solBody.pools[0]?.buyPressurePct).toBe(70);
    expect(categoryPoolQueries).toEqual(["pump-fun"]);

    expect((await app.fetch(`${ONCHAIN_CATEGORIES_PATH}?categoryId=bad/id`)).status).toBe(400);
    expect((await app.fetch(`${ONCHAIN_CATEGORIES_PATH}?network=eth`)).status).toBe(400);
  });

  it("fails closed with tierRequired=analyst on plan_error and no-store on upstream failures", async () => {
    const plan = setup({ planError: true });
    const cRes = await plan.app.fetch(COINS_SCREENER_PATH);
    expect(cRes.status).toBe(200);
    expect(cRes.headers.get("cache-control")).toBe("no-store");
    const cBody = (await cRes.json()) as CoinsScreenerRouteResponse;
    expect(cBody.coins).toEqual([]);
    expect(cBody.reason).toBe("plan_error");
    expect(cBody.tierRequired).toBe("analyst");

    const catRes = await plan.app.fetch(ONCHAIN_CATEGORIES_PATH);
    expect(catRes.headers.get("cache-control")).toBe("no-store");
    const catBody = (await catRes.json()) as OnchainCategoriesRouteResponse;
    expect(catBody.categories).toEqual([]);
    expect(catBody.tierRequired).toBe("analyst");

    const catPoolsRes = await plan.app.fetch(`${ONCHAIN_CATEGORIES_PATH}?categoryId=pump-fun`);
    const catPoolsBody = (await catPoolsRes.json()) as OnchainCategoriesRouteResponse;
    expect(catPoolsBody.pools).toEqual([]);
    expect(catPoolsBody.tierRequired).toBe("analyst");

    const down = setup({ failAll: true });
    const vRes = await down.app.fetch(VERIFIED_MINTS_PATH);
    expect(vRes.headers.get("cache-control")).toBe("no-store");
    expect(((await vRes.json()) as VerifiedMintsRouteResponse).reason).toBe("unreachable");

    const pRes = await down.app.fetch(`${POOL_SEARCH_PATH}?q=${USDC_MINT.slice(0, 6)}`);
    expect(pRes.headers.get("cache-control")).toBe("no-store");
    expect(((await pRes.json()) as PoolSearchRouteResponse).reason).toBe("rate_limited");
  });
});
