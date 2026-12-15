import { unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { createInstitutionalRoutes } from "./institutional-routes";
import {
  type InstitutionalPerpMarketInput,
  PERPS_UNDERLYINGS_PATH,
  type PerpsUnderlyingsRouteResponse,
  RWAS_PATH,
  type RwasRouteResponse,
  TREASURIES_PATH,
  type TreasuriesRouteResponse,
} from "./institutional-types";

const NOW = unixMs(1_797_100_000_000);

const SAMPLE_PERP_MARKETS: readonly InstitutionalPerpMarketInput[] = [
  {
    symbol: "SOL",
    venue: "pacifica",
    markPriceUsd: "184.5",
    indexPriceUsd: "184.4",
    fundingRateHourlyBps: 0.08,
    openInterestUsd: "120000000",
    maxLeverage: 50,
    observedAt: NOW,
  },
  {
    symbol: "SOL",
    venue: "jupiter_perps",
    markPriceUsd: "184.6",
    indexPriceUsd: "184.4",
    fundingRateHourlyBps: 0.12,
    openInterestUsd: "220000000",
    maxLeverage: 100,
    observedAt: NOW,
  },
  {
    symbol: "BTC",
    venue: "hyperliquid",
    markPriceUsd: "98500",
    indexPriceUsd: "98490",
    fundingRateHourlyBps: 0.15,
    openInterestUsd: "1400000000",
    maxLeverage: 50,
    observedAt: NOW,
  },
  {
    symbol: "ETH",
    venue: "lighter",
    markPriceUsd: "3650",
    indexPriceUsd: "3649",
    fundingRateHourlyBps: null,
    openInterestUsd: null,
    maxLeverage: 25,
    observedAt: NOW,
  },
  {
    symbol: "JUP",
    venue: "pacifica",
    markPriceUsd: "1.12",
    indexPriceUsd: "1.12",
    fundingRateHourlyBps: 0.05,
    openInterestUsd: "15000000",
    maxLeverage: 20,
    observedAt: NOW,
  },
];

interface SetupOptions {
  readonly failTreasuries?: boolean;
  readonly govNotFound?: boolean;
  readonly failRwas?: boolean;
  readonly underlyingsError?: "plan_error" | "unreachable";
}

function setup(opts: SetupOptions = {}) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  let treasuryCalls = 0;
  let rwaCalls = 0;
  let underlyingCalls = 0;

  const routes = createInstitutionalRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    listPerpMarkets: async () => SAMPLE_PERP_MARKETS,
    coingecko: {
      publicTreasuries: async (entity, coinId) => {
        treasuryCalls += 1;
        if (opts.failTreasuries) return { ok: false, reason: "unreachable", retryAt: null };
        if (entity === "governments" && opts.govNotFound) {
          return { ok: false, reason: "not_found", retryAt: null };
        }
        if (entity === "companies") {
          return {
            ok: true,
            value: {
              entity,
              coinId,
              totalHoldings: 1_250_000,
              totalValueUsd: 225_000_000,
              marketCapDominancePct: 0.25,
              holders: [
                {
                  name: "Solana Treasury Corp",
                  symbol: "NASDAQ:SOLT",
                  country: "US",
                  totalHoldings: 900_000,
                  entryValueUsd: 140_000_000,
                  currentValueUsd: 162_000_000,
                  pctOfTotalSupply: 0.18,
                },
                {
                  name: "Missing Metrics Co",
                  symbol: null,
                  country: "SG",
                  totalHoldings: null,
                  entryValueUsd: null,
                  currentValueUsd: null,
                  pctOfTotalSupply: null,
                },
              ],
              observedAt: NOW,
            },
          };
        }
        return {
          ok: true,
          value: {
            entity,
            coinId,
            totalHoldings: 250_000,
            totalValueUsd: 45_000_000,
            marketCapDominancePct: 0.05,
            holders: [
              {
                name: "Sovereign Digital Reserve",
                symbol: null,
                country: "CH",
                totalHoldings: 250_000,
                entryValueUsd: 30_000_000,
                currentValueUsd: 45_000_000,
                pctOfTotalSupply: 0.05,
              },
            ],
            observedAt: NOW,
          },
        };
      },
      rwaMarkets: async () => {
        rwaCalls += 1;
        if (opts.failRwas) return { ok: false, reason: "unreachable", retryAt: null };
        return {
          ok: true,
          value: {
            markets: [
              {
                id: "apple-xstock",
                symbol: "AAPLX",
                name: "Apple xStock",
                assetClass: "Tokenized Stocks",
                issuer: "Backed",
                chain: "solana",
                logoUrl: "https://coin-images.coingecko.com/coins/images/1/small/aaplx.png",
                priceUsd: 229.4,
                marketCapUsd: 95_000_000,
                volume24hUsd: 8_400_000,
                change24hPct: 1.45,
                yieldPct: null,
                lastUpdated: NOW,
              },
              {
                id: "pax-gold",
                symbol: "PAXG",
                name: "PAX Gold",
                assetClass: "Commodities",
                issuer: "Paxos",
                chain: "ethereum",
                logoUrl: null,
                priceUsd: 2650.5,
                marketCapUsd: 600_000_000,
                volume24hUsd: 42_000_000,
                change24hPct: -0.22,
                yieldPct: null,
                lastUpdated: NOW,
              },
              {
                id: "ondo-us-dollar-yield",
                symbol: "USDY",
                name: "Ondo US Dollar Yield",
                assetClass: "US Treasuries",
                issuer: "Ondo Finance",
                chain: "solana",
                logoUrl: null,
                priceUsd: 1.08,
                marketCapUsd: 450_000_000,
                volume24hUsd: null,
                change24hPct: 0.01,
                yieldPct: 4.85,
                lastUpdated: NOW,
              },
            ],
            observedAt: NOW,
          },
        };
      },
      derivativesUnderlyings: async () => {
        underlyingCalls += 1;
        if (opts.underlyingsError !== undefined) {
          return { ok: false, reason: opts.underlyingsError, retryAt: null };
        }
        return {
          ok: true,
          value: {
            underlyings: [
              {
                symbol: "BTC",
                name: "Bitcoin",
                coinId: "bitcoin",
                indexPriceUsd: 98_500,
                openInterestUsd: 28_000_000_000,
                volume24hUsd: 54_000_000_000,
                avgFundingRatePct: 0.01,
                basisPct: 0.05,
                contractsCount: 95,
                lastUpdated: NOW,
              },
              {
                symbol: "ETH",
                name: "Ethereum",
                coinId: "ethereum",
                indexPriceUsd: 3_650,
                openInterestUsd: 14_000_000_000,
                volume24hUsd: 25_000_000_000,
                avgFundingRatePct: 0.008,
                basisPct: 0.03,
                contractsCount: 80,
                lastUpdated: NOW,
              },
              {
                symbol: "SOL",
                name: "Solana",
                coinId: "solana",
                indexPriceUsd: 184.4,
                openInterestUsd: 3_400_000_000,
                volume24hUsd: 11_200_000_000,
                avgFundingRatePct: 0.015,
                basisPct: 0.04,
                contractsCount: 42,
                lastUpdated: NOW,
              },
              {
                symbol: "JUP",
                name: "Jupiter",
                coinId: "jupiter-exchange-solana",
                indexPriceUsd: 1.12,
                openInterestUsd: 150_000_000,
                volume24hUsd: 420_000_000,
                avgFundingRatePct: 0.006,
                basisPct: -0.02,
                contractsCount: 18,
                lastUpdated: NOW,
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
    counts: () => ({ treasuryCalls, rwaCalls, underlyingCalls }),
  };
}

describe("Institutional desk server routes (treasuries, rwas, perps underlyings)", () => {
  it("declares all 3 public routes, merges public treasuries, enriches RWAs, and compares perps underlyings", async () => {
    const { app, routes, counts } = setup();
    expect(routes.every((r) => r.access === "public")).toBe(true);
    expect(routes.map((r) => r.path)).toEqual([TREASURIES_PATH, RWAS_PATH, PERPS_UNDERLYINGS_PATH]);

    // 1. Treasuries: combines companies + governments and ranks ledger desc
    const tRes = await app.fetch(`${TREASURIES_PATH}?coin=solana`);
    expect(tRes.status).toBe(200);
    expect(tRes.headers.get("cache-control")).toBe(
      "public, max-age=300, stale-while-revalidate=7200",
    );
    const tBody = (await tRes.json()) as TreasuriesRouteResponse;
    expect(tBody).toMatchObject({
      coin: "solana",
      symbol: "SOL",
      totalHoldings: 1_500_000,
      totalValueUsd: 270_000_000,
      pctOfTotalSupply: 0.3,
      source: "coingecko",
      reason: null,
    });
    expect(tBody.ledger.map((e) => e.name)).toEqual([
      "Solana Treasury Corp",
      "Sovereign Digital Reserve",
      "Missing Metrics Co",
    ]);
    expect(tBody.ledger[2]?.totalHoldings).toBeNull();

    // SWR cache hit on second call
    await app.fetch(`${TREASURIES_PATH}?coin=solana`);
    expect(counts().treasuryCalls).toBe(2);

    // Invalid coin rejected with 400
    const badCoin = await app.fetch(`${TREASURIES_PATH}?coin=dogecoin`);
    expect(badCoin.status).toBe(400);

    // 2. RWAs: marks Solana-tradable REVIEWED_TOKENS with /t/[symbol]
    const rRes = await app.fetch(RWAS_PATH);
    expect(rRes.status).toBe(200);
    expect(rRes.headers.get("cache-control")).toBe(
      "public, max-age=120, stale-while-revalidate=1800",
    );
    const rBody = (await rRes.json()) as RwasRouteResponse;
    expect(rBody.summary).toMatchObject({
      totalMarkets: 3,
      solanaTradableCount: 1,
      totalMarketCapUsd: 1_145_000_000,
      totalVolume24hUsd: 50_400_000,
    });
    expect(rBody.markets[0]).toMatchObject({
      symbol: "AAPLX",
      category: "equities",
      tradableOnSolana: true,
      solanaSymbol: "AAPLx",
      tradeHref: "/t/AAPLx",
    });
    expect(rBody.markets[1]).toMatchObject({
      symbol: "PAXG",
      category: "commodities",
      tradableOnSolana: false,
      tradeHref: null,
    });
    expect(rBody.markets[2]).toMatchObject({
      symbol: "USDY",
      category: "treasuries",
      volume24hUsd: null,
      yieldPct: 4.85,
    });

    // 3. Perps underlyings: compares global OI & funding against Pennysia's venues
    const uRes = await app.fetch(PERPS_UNDERLYINGS_PATH);
    expect(uRes.status).toBe(200);
    expect(uRes.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    const uBody = (await uRes.json()) as PerpsUnderlyingsRouteResponse;
    expect(uBody.pennysiaVenueCount).toBe(4);
    expect(uBody.benchmarks.map((b) => b.symbol)).toEqual(["SOL", "BTC", "ETH", "JUP"]);

    const sol = uBody.benchmarks[0];
    expect(sol).toMatchObject({
      symbol: "SOL",
      globalOpenInterestUsd: 3_400_000_000,
      globalFundingRate24hBps: 4.5, // 0.015 * 300
      pennysiaVenueCount: 2,
      pennysiaVenues: ["jupiter_perps", "pacifica"],
      pennysiaTotalOpenInterestUsd: 340_000_000,
      pennysiaAvgFundingRateHourlyBps: 0.1,
      pennysiaAvgFundingRate24hBps: 2.4,
      pennysiaOiSharePct: 10,
      fundingEdge24hBps: 2.1, // 4.5 - 2.4 (Pennysia cheaper for longs)
      maxLeverage: 100,
    });

    // ETH has null Pennysia OI & funding — never synthesized to 0
    const eth = uBody.benchmarks[2];
    expect(eth?.pennysiaTotalOpenInterestUsd).toBeNull();
    expect(eth?.pennysiaAvgFundingRate24hBps).toBeNull();
    expect(eth?.fundingEdge24hBps).toBeNull();
  });

  it("handles partial treasury availability and fails closed with no-store on plan_error or outage", async () => {
    const partial = setup({ govNotFound: true });
    const pRes = await partial.app.fetch(`${TREASURIES_PATH}?coin=bitcoin`);
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as TreasuriesRouteResponse;
    expect(pBody.source).toBe("coingecko");
    expect(pBody.companies.holderCount).toBe(2);
    expect(pBody.governments.holderCount).toBe(0);
    expect(pBody.governments.reason).toBe("not_found");
    expect(pBody.governments.totalHoldings).toBeNull();

    const failed = setup({
      failTreasuries: true,
      failRwas: true,
      underlyingsError: "plan_error",
    });

    const tFail = await failed.app.fetch(`${TREASURIES_PATH}?coin=ethereum`);
    expect(tFail.status).toBe(200);
    expect(tFail.headers.get("cache-control")).toBe("no-store");
    expect(await tFail.json()).toMatchObject({
      coin: "ethereum",
      symbol: "ETH",
      source: null,
      reason: "unreachable",
      ledger: [],
    });

    const rFail = await failed.app.fetch(RWAS_PATH);
    expect(rFail.status).toBe(200);
    expect(rFail.headers.get("cache-control")).toBe("no-store");
    expect(await rFail.json()).toMatchObject({
      source: null,
      reason: "unreachable",
      markets: [],
    });

    const uFail = await failed.app.fetch(PERPS_UNDERLYINGS_PATH);
    expect(uFail.status).toBe(200);
    expect(uFail.headers.get("cache-control")).toBe("no-store");
    expect(await uFail.json()).toMatchObject({
      source: null,
      reason: "plan_error",
      tierRequired: "analyst",
      underlyings: [],
      benchmarks: [],
    });
  });
});
