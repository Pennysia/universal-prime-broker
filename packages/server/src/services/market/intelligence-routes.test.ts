import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { createMarketProRoutes } from "./intelligence-routes";

const NOW = unixMs(1_797_000_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const ECO_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const ONCHAIN_MINT = mint("3FKrq6mVxQ3NfSWry63MDb3gsQympsBW8pNYRX2XsfPK");

function setup(opts: { failGlobal?: boolean } = {}) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });

  const routes = createMarketProRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    getPerpVenues: async () => new Map([["SOL", ["pacifica", "phoenix", "jupiter_perps"]]]),
    getPerpMaxLeverage: async () =>
      new Map([
        ["SOL", 20],
        ["JUP", 10],
      ]),
    coingecko: {
      globalMarket: async () =>
        opts.failGlobal
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: {
                totalMarketCapUsd: 2_000_000_000_000,
                totalVolume24hUsd: 70_000_000_000,
                marketCapChange24hPct: 1.5,
                btcDominancePct: 54.0,
                ethDominancePct: 10.5,
                solDominancePct: 2.0,
                activeCryptocurrencies: 20_000,
                marketsCount: 1_500,
                observedAt: NOW,
              },
            },
      defiMarket: async () => ({
        ok: true,
        value: {
          defiMarketCapUsd: 75_000_000_000,
          tradingVolume24hUsd: 2_500_000_000,
          defiDominancePct: 4.1,
          topCoinName: "Hyperliquid",
          observedAt: NOW,
        },
      }),
      trending: async () => ({
        ok: true,
        value: {
          coins: [
            {
              id: "solana",
              symbol: "SOL",
              name: "Solana",
              logoUrl: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
              priceUsd: 56.2,
              change24hPct: 2.3,
              marketCapRank: 7,
            },
          ],
          categories: [],
          observedAt: NOW,
        },
      }),
      topMovers: async () => ({
        ok: true,
        value: {
          gainers: [
            {
              id: "eco-rocket",
              symbol: "ROCKET",
              name: "Eco Rocket",
              logoUrl: null,
              priceUsd: 1.25,
              change24hPct: 24.5,
              volume24hUsd: 5_000_000,
              marketCapRank: 210,
            },
          ],
          losers: [],
          observedAt: NOW,
        },
      }),
      categories: async () => ({
        ok: true,
        value: [
          {
            id: "solana-ecosystem",
            name: "Solana Ecosystem",
            marketCapUsd: 90_000_000_000,
            change24hPct: 3.1,
            volume24hUsd: 4_000_000_000,
            top3Logos: [],
          },
        ],
      }),
      news: async () => ({
        ok: true,
        value: [
          {
            title: "Solana DEX volume rises",
            url: "https://blockonomi.com/solana",
            imageUrl: "https://assets.coingecko.com/articles/images/42/large/solana.jpg",
            sourceName: "Blockonomi",
            author: null,
            postedAt: NOW,
            relatedCoinIds: ["solana"],
          },
        ],
      }),
      guides: async () => ({
        ok: true,
        value: [
          {
            title: "What Are Crypto Narratives? Top 10 Narratives for 2026",
            url: "https://www.coingecko.com/learn/crypto-narratives",
            imageUrl: "https://coin-images.coingecko.com/posts/images/864/large/narratives.png",
            sourceName: "CoinGecko",
            author: "Coingecko",
            postedAt: NOW,
            relatedCoinIds: ["solana", "bitcoin"],
          },
        ],
      }),
      trendingSolanaPools: async () => ({ ok: true, value: [] }),
      solanaPlatformIndex: async () => ({
        ok: true,
        value: {
          byCoinId: new Map([["eco-rocket", ECO_MINT]]),
          byMint: new Map([[ECO_MINT, { id: "eco-rocket", symbol: "ROCKET", name: "Eco Rocket" }]]),
          observedAt: NOW,
        },
      }),
      solanaEcosystem: async () => ({
        ok: true,
        value: [
          {
            id: "eco-rocket",
            symbol: "ROCKET",
            name: "Eco Rocket",
            logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/r.png",
            priceUsd: 1.25,
            change1hPct: 1.1,
            change24hPct: 24.5,
            change7dPct: 12.0,
            marketCapUsd: 100_000_000,
            marketCapRank: 210,
            volume24hUsd: 5_000_000,
            high24hUsd: 1.3,
            low24hUsd: 1.0,
            sparkline7d: [1.0, 1.25],
            observedAt: NOW,
          },
        ],
      }),
      coinProfile: async (id) =>
        id === "solana" || id === "eco-rocket"
          ? {
              ok: true,
              value: {
                id,
                symbol: id === "solana" ? "SOL" : "ROCKET",
                name: id === "solana" ? "Solana" : "Eco Rocket",
                sentimentUpPct: 65.0,
                sentimentDownPct: 35.0,
                marketCapRank: id === "solana" ? 7 : 210,
                athUsd: 293,
                athChangePct: -80,
                athDate: "2025-01-19T00:00:00Z",
                atlUsd: 0.5,
                atlChangePct: 11000,
                atlDate: "2020-05-11T00:00:00Z",
                circulatingSupply: 500_000_000,
                totalSupply: 600_000_000,
                maxSupply: null,
                priceUsd: 56.2,
                change24hPct: 2.3,
                change7dPct: 5.1,
                change30dPct: -3.2,
                change1yPct: 45.0,
                marketCapUsd: 33_000_000_000,
                fdvUsd: 36_000_000_000,
                volume24hUsd: 2_500_000_000,
                solanaMint: id === "eco-rocket" ? ECO_MINT : null,
                logoUrl: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
                description: "High-speed L1 blockchain.",
                categories: ["Layer 1 (L1)", "Solana Ecosystem"],
                genesisDate: "2020-03-16",
                watchlistUsers: 1_500_000,
                community: {
                  twitterFollowers: 3_000_000,
                  telegramUsers: 80_000,
                  redditSubscribers: 250_000,
                },
                links: {
                  website: "https://solana.com/",
                  whitepaper: "https://solana.com/solana-whitepaper.pdf",
                  x: "https://x.com/solana",
                  telegram: "https://t.me/solana",
                  discord: "https://discord.com/invite/solana",
                  github: "https://github.com/solana-labs/solana",
                  reddit: "https://www.reddit.com/r/solana",
                  coingecko: `https://www.coingecko.com/en/coins/${id}`,
                },
                observedAt: NOW,
              },
            }
          : { ok: false, reason: "not_found", retryAt: null },
      solanaTokenInfo: {
        async load(targetMint) {
          if (targetMint !== ONCHAIN_MINT) {
            return { ok: false, reason: "not_found", retryAt: null };
          }
          return {
            ok: true,
            value: {
              mint: ONCHAIN_MINT,
              name: "Fresh Onchain Gem",
              symbol: "GEM",
              decimals: 6,
              coingeckoCoinId: null,
              gtScore: 78,
              gtScoreDetails: null,
              mintAuthority: "no",
              freezeAuthority: "no",
              isHoneypot: "no",
              holdersCount: 1400,
              holderDistribution: null,
              imageUrl: "https://coin-images.coingecko.com/coins/images/1/large/gem.png",
              websites: ["https://gem.example/"],
              twitterHandle: "gem_sol",
              telegramHandle: null,
              discordUrl: null,
              description: "Freshly launched Solana DEX token.",
              observedAt: NOW,
            },
          };
        },
      },
    },
  });

  const app = routeHarness(routes, { clock, log, timers });
  return { app, routes };
}

describe("market pro routes (intelligence, universe, profile)", () => {
  it("declares all 3 public routes and enriches /api/v1/market/intelligence with partial-outage resilience", async () => {
    const { app, routes } = setup({ failGlobal: true });
    expect(routes.every((r) => r.access === "public")).toBe(true);
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /api/v1/market/intelligence",
      "GET /api/v1/market/health",
      "GET /api/v1/tokens/universe",
      "GET /api/v1/tokens/:key/profile",
      "GET /api/v1/market/calendar",
      "GET /api/v1/tokens/:key/events",
      "GET /api/v1/tokens/:key/fundamentals",
    ]);

    const res = await app.fetch("/api/v1/market/intelligence");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      global: unknown;
      defi: { topCoinName: string };
      solSentiment: { upPct: number };
      gainers: { id: string; solanaMint: string | null }[];
      trending: {
        coins: { id: string; reviewedSymbol: string | null; solanaMint: string | null }[];
      };
      sectors: { id: string }[];
      news: { title: string; imageUrl: string | null }[];
      articles: { title: string; url: string; imageUrl: string | null }[];
      source: string;
    };
    expect(body.global).toBeNull(); // failed section fails closed without breaking response
    expect(body.defi.topCoinName).toBe("Hyperliquid");
    expect(body.solSentiment.upPct).toBe(65);
    expect(body.gainers[0]).toMatchObject({ id: "eco-rocket", solanaMint: ECO_MINT });
    expect(body.trending.coins[0]).toMatchObject({
      id: "solana",
      reviewedSymbol: "SOL",
      solanaMint: SOL_MINT,
    });
    expect(body.sectors[0]?.id).toBe("solana-ecosystem");
    expect(body.news[0]).toMatchObject({
      title: "Solana DEX volume rises",
      imageUrl: "https://assets.coingecko.com/articles/images/42/large/solana.jpg",
    });
    expect(body.articles[0]).toMatchObject({
      title: "What Are Crypto Narratives? Top 10 Narratives for 2026",
      url: "https://www.coingecko.com/learn/crypto-narratives",
      imageUrl: "https://coin-images.coingecko.com/posts/images/864/large/narratives.png",
    });
    expect(body.source).toBe("coingecko");
  });

  it("merges reviewed + ecosystem tokens on /api/v1/tokens/universe with perp tags and search filter", async () => {
    const { app } = setup();
    const res = await app.fetch("/api/v1/tokens/universe");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      totalCount: number;
      reviewedCount: number;
      ecosystemCount: number;
      tokens: {
        symbol: string;
        tier: string;
        hasPerp: boolean;
        maxPerpLeverage: number | null;
        perpVenues: string[];
      }[];
    };
    expect(body.reviewedCount).toBe(REVIEWED_TOKENS.length);
    expect(body.ecosystemCount).toBe(1);
    expect(body.totalCount).toBe(REVIEWED_TOKENS.length + 1);
    const sol = body.tokens.find((t) => t.symbol === "SOL");
    expect(sol).toMatchObject({
      tier: "reviewed",
      hasPerp: true,
      maxPerpLeverage: 20,
      perpVenues: ["pacifica", "phoenix", "jupiter_perps"],
    });
    const usdc = body.tokens.find((t) => t.symbol === "USDC");
    expect(usdc?.maxPerpLeverage).toBeNull();

    const filtered = await app.fetch("/api/v1/tokens/universe?q=rocket&limit=10");
    expect(filtered.status).toBe(200);
    const fBody = (await filtered.json()) as { totalCount: number; tokens: { symbol: string }[] };
    expect(fBody.totalCount).toBe(1);
    expect(fBody.tokens[0]?.symbol).toBe("ROCKET");

    expect((await app.fetch("/api/v1/tokens/universe?limit=1500")).status).toBe(400);
  });

  it("resolves /api/v1/tokens/:key/profile by symbol, mint, and coingeckoId, and returns 404 when unknown", async () => {
    const { app } = setup();

    const bySym = await app.fetch("/api/v1/tokens/sol/profile");
    expect(bySym.status).toBe(200);
    expect(await bySym.json()).toMatchObject({
      tier: "reviewed",
      mint: SOL_MINT,
      symbol: "SOL",
      sentimentUpPct: 65,
      source: "coingecko",
    });

    const byMint = await app.fetch(`/api/v1/tokens/${ECO_MINT}/profile`);
    expect(byMint.status).toBe(200);
    expect(await byMint.json()).toMatchObject({
      tier: "ecosystem",
      mint: ECO_MINT,
      symbol: "ROCKET",
      coingeckoId: "eco-rocket",
    });

    const byOnchainMint = await app.fetch(`/api/v1/tokens/${ONCHAIN_MINT}/profile`);
    expect(byOnchainMint.status).toBe(200);
    expect(await byOnchainMint.json()).toMatchObject({
      tier: "ecosystem",
      mint: ONCHAIN_MINT,
      symbol: "GEM",
      name: "Fresh Onchain Gem",
      decimals: 6,
      coingeckoId: null,
      source: "coingecko",
    });

    const missing = await app.fetch("/api/v1/tokens/definitely-unknown-coin-xyz/profile");
    expect(missing.status).toBe(404);
  });
});
