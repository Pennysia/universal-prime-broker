import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  createDefiLoader,
  createGlobalLoader,
  createTopMoversLoader,
  createTrendingLoader,
  DEFI_TTL_MS,
  GLOBAL_TTL_MS,
  MOVERS_TTL_MS,
  parseDefi,
  parseGlobal,
  parseTopMovers,
  parseTrending,
  TRENDING_TTL_MS,
} from "./intelligence";
import {
  CATEGORIES_TTL_MS,
  createCategoriesLoader,
  createGuidesLoader,
  createNewsLoader,
  createTrendingPoolsLoader,
  GUIDES_TTL_MS,
  guidesRequest,
  NEWS_TTL_MS,
  parseCategories,
  parseNews,
  parseTrendingPools,
  TRENDING_POOLS_TTL_MS,
} from "./intelligence-feed";

const NOW = unixMs(1_797_000_000_000);
const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

describe("coingecko intelligence & feed endpoints", () => {
  it("parses /global, /global/decentralized_finance_defi, /search/trending, and /coins/top_gainers_losers", () => {
    const g = parseGlobal(
      {
        data: {
          active_cryptocurrencies: 20_000,
          markets: 1_500,
          total_market_cap: { usd: 2_500_000_000_000 },
          total_volume: { usd: 80_000_000_000 },
          market_cap_change_percentage_24h_usd: -2.4,
          market_cap_percentage: { btc: 54.1, eth: 10.2, sol: 2.1 },
        },
      },
      NOW,
    );
    expect(g).toMatchObject({
      totalMarketCapUsd: 2_500_000_000_000,
      btcDominancePct: 54.1,
      solDominancePct: 2.1,
      marketsCount: 1_500,
    });
    expect(parseGlobal({}, NOW)).toBeNull();

    const d = parseDefi(
      {
        data: {
          defi_market_cap: "75000000000",
          trading_volume_24h: "2500000000",
          defi_dominance: "4.2",
          top_coin_name: "Hyperliquid",
        },
      },
      NOW,
    );
    expect(d).toMatchObject({ defiMarketCapUsd: 75_000_000_000, topCoinName: "Hyperliquid" });

    const tr = parseTrending(
      {
        coins: [
          {
            item: {
              id: "solana",
              symbol: "sol",
              name: "Solana",
              market_cap_rank: 7,
              small: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
              data: { price: 56.2, price_change_percentage_24h: { usd: 3.1 } },
            },
          },
        ],
        categories: [
          {
            id: 90,
            slug: "solana-ecosystem",
            name: "Solana Ecosystem",
            data: {
              market_cap: 90_000_000_000,
              total_volume: 5_000_000_000,
              market_cap_change_percentage_24h: { usd: 4.5 },
            },
          },
        ],
      },
      NOW,
    );
    expect(tr?.coins[0]).toMatchObject({ id: "solana", symbol: "SOL", priceUsd: 56.2 });
    expect(tr?.categories[0]).toMatchObject({ id: "solana-ecosystem", change24hPct: 4.5 });

    const mv = parseTopMovers(
      {
        top_gainers: [
          {
            id: "jupiter-exchange-solana",
            symbol: "jup",
            name: "Jupiter",
            image: "https://coin-images.coingecko.com/coins/images/34188/small/jup.png",
            market_cap_rank: 65,
            usd: 0.45,
            usd_24h_vol: 120_000_000,
            usd_24h_change: 18.4,
          },
        ],
        top_losers: [],
      },
      NOW,
    );
    expect(mv?.gainers[0]).toMatchObject({ symbol: "JUP", change24hPct: 18.4 });
  });

  it("parses categories, https-only news, and trending Solana pools with strict CSP/address checks", () => {
    const cats = parseCategories([
      {
        id: "solana-ecosystem",
        name: "Solana Ecosystem",
        market_cap: 80_000_000_000,
        market_cap_change_24h: 2.5,
        volume_24h: 6_000_000_000,
        top_3_coins: [
          "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
          "https://evil.example.com/bad.png",
        ],
      },
    ]);
    expect(cats?.[0]?.top3Logos).toEqual([
      "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
    ]);

    const articles = parseNews([
      {
        title: "Solana Volume Surges",
        url: "https://blockonomi.com/solana-volume",
        image: "https://assets.coingecko.com/articles/images/1234/large/solana.jpg",
        source_name: "Blockonomi",
        author: "Alex",
        posted_at: "2026-12-11T20:00:00Z",
        related_coin_ids: ["solana"],
      },
      {
        title: "Untrusted Image Stripped",
        url: "https://blockonomi.com/other",
        image: "https://evil.example.com/tracker.jpg",
        source_name: "Blockonomi",
      },
      {
        title: "Non-HTTPS Image Stripped",
        url: "https://blockonomi.com/other-2",
        image: "http://assets.coingecko.com/articles/images/9/large/bad.jpg",
        source_name: "Blockonomi",
      },
      {
        title: "Insecure Link Dropped",
        url: "http://insecure.example.com/x",
        source_name: "Bad",
      },
    ]);
    expect(articles).toHaveLength(3);
    expect(articles?.[0]).toMatchObject({
      title: "Solana Volume Surges",
      imageUrl: "https://assets.coingecko.com/articles/images/1234/large/solana.jpg",
    });
    expect(articles?.[1]?.imageUrl).toBeNull();
    expect(articles?.[2]?.imageUrl).toBeNull();

    const pools = parseTrendingPools({
      data: [
        {
          id: `solana_${POOL_ADDR}`,
          attributes: {
            address: POOL_ADDR,
            name: "SOL / USDC",
            base_token_price_usd: "56.25",
            price_change_percentage: { h24: "4.2" },
            volume_usd: { h24: "12000000" },
            reserve_in_usd: "5000000",
            transactions: { h24: { buys: 1200, sells: 900 } },
          },
          relationships: {
            dex: { data: { id: "orca" } },
            base_token: { data: { id: `solana_${SOL_MINT}` } },
          },
        },
      ],
    });
    expect(pools?.[0]).toMatchObject({
      poolAddress: POOL_ADDR,
      dex: "orca",
      buys24h: 1200,
      sells24h: 900,
      baseTokenMint: SOL_MINT,
    });
  });

  it("caches in memory up to TTL (<= 24 h), single-flights concurrent calls, and never caches errors", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let fail = true;
    const call: CgCall = async (req): Promise<CgCallResult> => {
      calls += 1;
      if (fail) return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
      if (req.path === "/global") {
        return {
          ok: true,
          fetchedAt: clock.now(),
          json: { data: { total_market_cap: { usd: 100 } } },
        };
      }
      if (req.path === "/global/decentralized_finance_defi") {
        return { ok: true, fetchedAt: clock.now(), json: { data: { defi_market_cap: "50" } } };
      }
      if (req.path === "/search/trending") {
        return { ok: true, fetchedAt: clock.now(), json: { coins: [], categories: [] } };
      }
      if (req.path === "/coins/top_gainers_losers") {
        return { ok: true, fetchedAt: clock.now(), json: { top_gainers: [], top_losers: [] } };
      }
      if (req.path === "/coins/categories") return { ok: true, fetchedAt: clock.now(), json: [] };
      if (req.path === "/news") return { ok: true, fetchedAt: clock.now(), json: [] };
      return { ok: true, fetchedAt: clock.now(), json: { data: [] } };
    };

    const loadGlobal = createGlobalLoader(call, clock);
    expect((await loadGlobal("interactive")).ok).toBe(false);
    expect(calls).toBe(1);

    fail = false;
    const [a, b] = await Promise.all([loadGlobal("interactive"), loadGlobal("interactive")]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    // Hit cache within TTL
    clock.advance(GLOBAL_TTL_MS - 1);
    expect((await loadGlobal("interactive")).ok).toBe(true);
    expect(calls).toBe(2);

    // Confirm all other loaders work cleanly
    expect((await createDefiLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createTrendingLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createTopMoversLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createCategoriesLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createNewsLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createGuidesLoader(call, clock)("interactive")).ok).toBe(true);
    expect((await createTrendingPoolsLoader(call, clock)("interactive")).ok).toBe(true);
    expect(guidesRequest()).toEqual({
      host: "coins",
      path: "/news",
      query: { coin_id: "solana", type: "guides", per_page: "12" },
      endpoint: "CG news/guides",
    });

    for (const ttl of [
      GLOBAL_TTL_MS,
      DEFI_TTL_MS,
      TRENDING_TTL_MS,
      MOVERS_TTL_MS,
      CATEGORIES_TTL_MS,
      NEWS_TTL_MS,
      GUIDES_TTL_MS,
      TRENDING_POOLS_TTL_MS,
    ]) {
      expect(ttl).toBeLessThanOrEqual(24 * 60 * 60_000);
    }
  });
});
