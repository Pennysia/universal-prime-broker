import type { CategoryMarketCoin } from "@upb/coingecko/endpoints/market-health";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import type { MarketHealthWire } from "./health-types";
import { createMarketProRoutes } from "./intelligence-routes";

const NOW = unixMs(1_797_000_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");

function coin(
  id: string,
  symbol: string,
  name: string,
  priceUsd: number,
  change24hPct: number,
  marketCapUsd: number,
  volume24hUsd: number,
  extra: Partial<CategoryMarketCoin> = {},
): CategoryMarketCoin {
  return {
    id,
    symbol,
    name,
    logoUrl: `https://coin-images.coingecko.com/coins/images/1/large/${id}.png`,
    priceUsd,
    change1hPct: change24hPct / 4,
    change24hPct,
    change7dPct: change24hPct * 2,
    marketCapUsd,
    marketCapRank: 1,
    volume24hUsd,
    high24hUsd: priceUsd * 1.03,
    low24hUsd: priceUsd * 0.96,
    athChangePct: -25,
    observedAt: NOW,
    ...extra,
  };
}

const CAT_FIXTURES: Record<string, readonly CategoryMarketCoin[]> = {
  "layer-1": [
    coin("bitcoin", "BTC", "Bitcoin", 92_000, 3.2, 1_800_000_000_000, 40_000_000_000, {
      athChangePct: -4.5,
      high24hUsd: 92_200,
    }),
    coin("ethereum", "ETH", "Ethereum", 3_400, 2.1, 410_000_000_000, 18_000_000_000),
    coin("solana", "SOL", "Solana", 185, 6.4, 88_000_000_000, 5_500_000_000, {
      athChangePct: -7.0,
      high24hUsd: 186,
    }),
    // Intentional duplicate with meme-token: DOGE should stay in Memes (higher specificity).
    coin("dogecoin", "DOGE", "Dogecoin", 0.35, -6.2, 50_000_000_000, 4_000_000_000, {
      low24hUsd: 0.34,
    }),
  ],
  "decentralized-finance-defi": [
    coin("uniswap", "UNI", "Uniswap", 12, 4.1, 7_200_000_000, 600_000_000),
    coin("jupiter-exchange-solana", "JUP", "Jupiter", 1.1, 8.5, 1_500_000_000, 450_000_000),
  ],
  "artificial-intelligence": [
    coin("bittensor", "TAO", "Bittensor", 520, -3.5, 3_800_000_000, 220_000_000, {
      low24hUsd: 420,
    }),
  ],
  "meme-token": [
    coin("dogecoin", "DOGE", "Dogecoin", 0.35, -6.2, 50_000_000_000, 4_000_000_000, {
      low24hUsd: 0.34,
    }),
    coin("bonk", "BONK", "Bonk", 0.00003, 9.2, 2_200_000_000, 700_000_000),
  ],
  "real-world-assets-rwa": [
    coin("ondo-finance", "ONDO", "Ondo", 1.4, 2.8, 2_000_000_000, 350_000_000),
  ],
  "tokenized-stock": [
    coin("backed-nvidia", "NVDAx", "NVIDIA xStock", 142, 1.9, 120_000_000, 25_000_000),
  ],
  stablecoins: [coin("tether", "USDT", "Tether", 1.0, 0.01, 135_000_000_000, 80_000_000_000)],
  "solana-ecosystem": [
    coin("solana", "SOL", "Solana", 185, 6.4, 88_000_000_000, 5_500_000_000, {
      athChangePct: -7.0,
    }),
  ],
};

function setup(opts: { failAll?: boolean } = {}) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  let peakInFlight = 0;
  let inFlight = 0;

  const routes = createMarketProRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    getPerpVenues: async () => new Map([["SOL", ["pacifica", "jupiter_perps"]]]),
    getPerpMaxLeverage: async () =>
      new Map([
        ["SOL", 20],
        ["JUP", 10],
      ]),
    coingecko: {
      globalMarket: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: {
                totalMarketCapUsd: 3_100_000_000_000,
                totalVolume24hUsd: 140_000_000_000,
                marketCapChange24hPct: 2.4,
                btcDominancePct: 58.1,
                ethDominancePct: 13.2,
                solDominancePct: 2.8,
                activeCryptocurrencies: 16_500,
                marketsCount: 1_200,
                observedAt: NOW,
              },
            },
      defiMarket: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: {
                defiMarketCapUsd: 110_000_000_000,
                tradingVolume24hUsd: 8_000_000_000,
                defiDominancePct: 3.5,
                topCoinName: "Uniswap",
                observedAt: NOW,
              },
            },
      categories: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: [
                {
                  id: "layer-1",
                  name: "Layer 1 (L1)",
                  marketCapUsd: 2_300_000_000_000,
                  change24hPct: 2.7,
                  volume24hUsd: 70_000_000_000,
                  top3Logos: [],
                },
                {
                  id: "decentralized-finance-defi",
                  name: "Decentralized Finance (DeFi)",
                  marketCapUsd: 110_000_000_000,
                  change24hPct: 4.5,
                  volume24hUsd: 9_000_000_000,
                  top3Logos: [],
                },
                {
                  id: "meme-token",
                  name: "Meme",
                  marketCapUsd: 65_000_000_000,
                  change24hPct: -2.1,
                  volume24hUsd: 8_000_000_000,
                  top3Logos: [],
                },
              ],
            },
      trending: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: {
                coins: [
                  {
                    id: "solana",
                    symbol: "SOL",
                    name: "Solana",
                    logoUrl: null,
                    priceUsd: 185,
                    change24hPct: 6.4,
                    marketCapRank: 5,
                  },
                ],
                categories: [],
                observedAt: NOW,
              },
            },
      trendingSolanaPools: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: [
                {
                  poolAddress: "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm",
                  name: "SOL / USDC",
                  dex: "orca",
                  priceUsd: 185,
                  change24hPct: 6.4,
                  volume24hUsd: 50_000_000,
                  reserveUsd: 20_000_000,
                  buys24h: 1000,
                  sells24h: 900,
                  baseTokenMint: SOL_MINT,
                },
              ],
            },
      categoryMarkets: async (q) => {
        if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return { ok: true, value: CAT_FIXTURES[q.category ?? ""] ?? [] };
      },
      coinMarkets: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: new Map([
                [
                  "solana",
                  {
                    id: "solana",
                    symbol: "SOL",
                    name: "Solana",
                    priceUsd: 185,
                    change1hPct: 1.5,
                    change24hPct: 6.4,
                    change7dPct: 12,
                    marketCapUsd: 88_000_000_000,
                    volume24hUsd: 5_500_000_000,
                    high24hUsd: 186,
                    low24hUsd: 173,
                    sparkline7d: null,
                    observedAt: NOW,
                  },
                ],
                [
                  "bonk",
                  {
                    id: "bonk",
                    symbol: "BONK",
                    name: "Bonk",
                    priceUsd: 0.00003,
                    change1hPct: 2,
                    change24hPct: 9.2,
                    change7dPct: 14,
                    marketCapUsd: 2_200_000_000,
                    volume24hUsd: 700_000_000,
                    high24hUsd: 0.000031,
                    low24hUsd: 0.000027,
                    sparkline7d: null,
                    observedAt: NOW,
                  },
                ],
              ]),
            },
    },
  });

  return { app: routeHarness(routes, { clock, log, timers }), peakInFlight: () => peakInFlight };
}

describe("GET /api/v1/market/health", () => {
  it("builds multi-sector global health, deduplicates by specificity, bounds concurrency <= 4, and computes breadth/watchlist/movers", async () => {
    const { app, peakInFlight } = setup();
    const res = await app.fetch("/api/v1/market/health");
    expect(res.status).toBe(200);
    expect(peakInFlight()).toBeLessThanOrEqual(4);

    const body = (await res.json()) as MarketHealthWire;
    expect(body.scope).toBe("global");
    expect(body.source).toBe("coingecko");
    expect(body.macro.btcDominancePct).toBe(58.1);
    expect(body.benchmarks.map((b) => b.symbol)).toEqual(["BTC", "ETH", "SOL", "DeFi"]);
    expect(body.benchmarks[2]?.tradeHref).toBe("/t/SOL");

    // DOGE appears in Memes, not duplicated into Layer 1.
    const l1 = body.mapGroups.find((g) => g.id === "layer-1");
    const memes = body.mapGroups.find((g) => g.id === "meme-token");
    expect(l1?.tokens.some((t) => t.id === "dogecoin")).toBe(false);
    expect(memes?.tokens.some((t) => t.id === "dogecoin")).toBe(true);

    // Breadth computed strictly from deduplicated active tokens (10 unique tokens across 6 slices).
    expect(body.breadth.totalCount).toBe(10);
    expect(body.breadth.upCount).toBe(7);
    expect(body.breadth.downCount).toBe(2);
    expect(body.breadth.flatCount).toBe(1);
    expect(body.breadth.nearAthCount).toBe(2); // BTC (-4.5%) & SOL (-7.0%)
    expect(body.breadth.nearLowCount).toBe(1); // DOGE
    expect(body.breadth.bigGainersCount).toBe(3); // SOL, JUP, BONK
    expect(body.breadth.bigLosersCount).toBe(1); // DOGE

    // Watchlist badges include authentic Trending #1, Hot pool, Near ATH — NEVER "Perps live".
    const solWatch = body.watchlist.find((w) => w.id === "solana");
    expect(solWatch?.badges).toContain("Trending #1");
    expect(solWatch?.badges).toContain("Hot pool");
    expect(solWatch?.maxPerpLeverage).toBe(20);
    expect(body.watchlist.every((w) => !w.badges.includes("Perps live"))).toBe(true);

    // Map tokens & movers carry exact usable maxPerpLeverage (null when unavailable).
    const solTile = l1?.tokens.find((t) => t.id === "solana");
    expect(solTile?.maxPerpLeverage).toBe(20);
    expect(l1?.tokens.find((t) => t.id === "bitcoin")?.maxPerpLeverage).toBeNull();
    const jupMover = body.gainers.find((m) => m.symbol === "JUP");
    expect(jupMover?.maxPerpLeverage).toBe(10);

    // Movers sorted accurately with stablecoins excluded from non-stable scopes.
    expect(body.gainers[0]?.symbol).toBe("BONK");
    expect(body.losers[0]?.symbol).toBe("DOGE");
    expect(body.mostActive[0]?.symbol).toBe("BTC");
    expect(body.mostActive.some((m) => m.symbol === "USDT")).toBe(false);
    expect(body.gainers.some((m) => m.symbol === "USDT")).toBe(false);
  });

  it("supports submarket drill-down, solana scope grouping, rwa scope, and strict query validation", async () => {
    const { app } = setup();

    const sub = await app.fetch("/api/v1/market/health?scope=global&submarket=meme-token");
    expect(sub.status).toBe(200);
    const subBody = (await sub.json()) as MarketHealthWire;
    expect(subBody.submarket).toBe("meme-token");
    expect(subBody.submarketName).toBe("Meme");
    expect(subBody.mapGroups).toHaveLength(1);
    expect(subBody.breadth.totalCount).toBe(2);

    const sol = await app.fetch("/api/v1/market/health?scope=solana");
    expect(sol.status).toBe(200);
    const solBody = (await sol.json()) as MarketHealthWire;
    expect(solBody.scope).toBe("solana");
    expect(solBody.mapGroups.some((g) => g.id === "solana-token")).toBe(true);
    expect(solBody.sectors.some((s) => s.id === "solana-token")).toBe(true);

    const rwa = await app.fetch("/api/v1/market/health?scope=rwa");
    expect(rwa.status).toBe(200);
    const rwaBody = (await rwa.json()) as MarketHealthWire;
    expect(rwaBody.mapGroups.map((g) => g.id).sort()).toEqual([
      "real-world-assets-rwa",
      "tokenized-stock",
    ]);

    const badScope = await app.fetch("/api/v1/market/health?scope=mars");
    expect(badScope.status).toBe(400);
    const badInd = await app.fetch("/api/v1/market/health?industry=unknown");
    expect(badInd.status).toBe(400);
    const badSub = await app.fetch("/api/v1/market/health?submarket=../bad");
    expect(badSub.status).toBe(400);
  });

  it("fails closed with source: null and no-store when all CoinGecko loaders fail", async () => {
    const { app } = setup({ failAll: true });
    const res = await app.fetch("/api/v1/market/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as MarketHealthWire;
    expect(body.source).toBeNull();
    expect(body.mapGroups).toEqual([]);
    expect(body.breadth.totalCount).toBe(0);
  });
});
