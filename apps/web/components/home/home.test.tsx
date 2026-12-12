import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import type { CentiBps, UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { Explore, filterAndSortTokens } from "./Explore";
import { selectFeaturedTokens } from "./FeaturedTokenCard";
import {
  formatRelativeAge,
  type HeroIntelligenceData,
  resolveIntelTokenHref,
} from "./HeroIntelCards";
import { StorefrontView } from "./Storefront";

const SAMPLE_SPARK = Array.from({ length: 30 }, (_, i) => 100 + i * 0.8);
const DOWN_SPARK = Array.from({ length: 30 }, (_, i) => 120 - i * 0.6);

function sampleMarket(): MarketSnapshot {
  const bySym = new Map(REVIEWED_TOKENS.map((t) => [t.symbol, t]));
  const sol = bySym.get("SOL");
  const jup = bySym.get("JUP");
  const ray = bySym.get("RAY");
  const usdc = bySym.get("USDC");
  const bonk = bySym.get("BONK");
  const observedAt = 1_740_000_000_000 as UnixMs;

  return {
    fetchedAt: observedAt,
    source: "coingecko",
    tokens: [
      ...(sol
        ? [
            {
              mint: sol.mint,
              priceUsd: 184.5,
              change1hPct: 0.4,
              change24hPct: 4.25,
              change7dPct: 9.1,
              marketCapUsd: 88_000_000_000,
              volume24hUsd: 4_200_000_000,
              high24hUsd: 188,
              low24hUsd: 175,
              sparkline7d: SAMPLE_SPARK,
              observedAt,
            },
          ]
        : []),
      ...(jup
        ? [
            {
              mint: jup.mint,
              priceUsd: 0.92,
              change1hPct: 0.1,
              change24hPct: 6.4,
              change7dPct: 12.2,
              marketCapUsd: 2_600_000_000,
              volume24hUsd: 310_000_000,
              high24hUsd: 0.95,
              low24hUsd: 0.86,
              sparkline7d: SAMPLE_SPARK,
              observedAt,
            },
          ]
        : []),
      ...(ray
        ? [
            {
              mint: ray.mint,
              priceUsd: 3.45,
              change1hPct: -0.3,
              change24hPct: -2.15,
              change7dPct: -5.4,
              marketCapUsd: 1_000_000_000,
              volume24hUsd: 180_000_000,
              high24hUsd: 3.6,
              low24hUsd: 3.38,
              sparkline7d: DOWN_SPARK,
              observedAt,
            },
          ]
        : []),
      ...(usdc
        ? [
            {
              mint: usdc.mint,
              priceUsd: 1.0,
              change1hPct: 0,
              change24hPct: 0.01,
              change7dPct: 0.02,
              marketCapUsd: 42_000_000_000,
              volume24hUsd: 6_500_000_000,
              high24hUsd: 1.001,
              low24hUsd: 0.999,
              sparkline7d: SAMPLE_SPARK,
              observedAt,
            },
          ]
        : []),
      ...(bonk
        ? [
            {
              mint: bonk.mint,
              priceUsd: 0.000024,
              change1hPct: -0.9,
              change24hPct: -4.8,
              change7dPct: -8.1,
              marketCapUsd: 1_800_000_000,
              volume24hUsd: 240_000_000,
              high24hUsd: 0.000026,
              low24hUsd: 0.000023,
              sparkline7d: DOWN_SPARK,
              observedAt,
            },
          ]
        : []),
    ],
  };
}

function sampleMeta(): MetaView {
  return {
    plan: {
      plan: "keyless",
      state: "resolved",
      precision: "minute",
      label: "Keyless · minute candles",
      resolvedAt: 1_740_000_000_000 as UnixMs,
    },
    capabilities: { orders: true, sender: false, secondCandles: false },
    providers: [
      { id: "jupiter", enabled: true, needsKey: false },
      { id: "raydium", enabled: true, needsKey: false },
      { id: "raptor", enabled: true, needsKey: false },
      { id: "zerox", enabled: true, needsKey: true },
      { id: "titan", enabled: false, needsKey: true },
      { id: "okx", enabled: false, needsKey: true },
      { id: "dflow", enabled: false, needsKey: true },
      { id: "bitget", enabled: false, needsKey: true },
      { id: "binance", enabled: false, needsKey: true },
      { id: "hashflow", enabled: false, needsKey: true },
      { id: "liquidmesh", enabled: false, needsKey: true },
    ],
    attribution: [],
    rent: { "spl-token": null, "token-2022": null },
    assumptions: {
      bandFloorCentiBps: { candles: 100n as CentiBps, priorTrade: 100n as CentiBps },
      indexLagMs: 120_000,
    },
  };
}

function sampleIntelligence(): HeroIntelligenceData {
  const observedAt = 1_740_000_000_000;
  return {
    global: {
      totalMarketCapUsd: 1_730_000_000_000,
      totalVolume24hUsd: 82_000_000_000,
      marketCapChange24hPct: 2.35,
      btcDominancePct: 58.1,
      ethDominancePct: 11.4,
      solDominancePct: 4.2,
    },
    solSentiment: { upPct: 65.4, downPct: 34.6 },
    gainers: [
      {
        id: "jupiter-exchange-solana",
        symbol: "JUP",
        name: "Jupiter",
        logoUrl: null,
        priceUsd: 0.92,
        change24hPct: 14.5,
        volume24hUsd: 310_000_000,
        solanaMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        reviewedSymbol: "JUP",
      },
      {
        id: "ecosystem-mint",
        symbol: "DRIFT",
        name: "Drift",
        logoUrl: null,
        priceUsd: 1.15,
        change24hPct: 11.2,
        volume24hUsd: 65_000_000,
        solanaMint: "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7",
        reviewedSymbol: null,
      },
      {
        id: "bitcoin",
        symbol: "BTC",
        name: "Bitcoin",
        logoUrl: null,
        priceUsd: 95_000,
        change24hPct: 3.1,
        volume24hUsd: 24_000_000_000,
        solanaMint: null,
        reviewedSymbol: null,
      },
    ],
    losers: [
      {
        id: "bonk",
        symbol: "BONK",
        name: "Bonk",
        logoUrl: null,
        priceUsd: 0.000024,
        change24hPct: -6.8,
        volume24hUsd: 240_000_000,
        solanaMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        reviewedSymbol: "BONK",
      },
    ],
    trending: {
      coins: [
        {
          id: "solana",
          symbol: "SOL",
          name: "Solana",
          logoUrl: null,
          priceUsd: 184.5,
          change24hPct: 4.25,
          solanaMint: "So11111111111111111111111111111111111111112",
          reviewedSymbol: "SOL",
        },
      ],
    },
    trendingPools: [
      {
        poolAddress: "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj",
        name: "SOL / USDC",
        dex: "raydium",
        priceUsd: 184.5,
        change24hPct: 4.2,
        volume24hUsd: 42_000_000,
        reserveUsd: 18_000_000,
        buys24h: 680,
        sells24h: 320,
        baseTokenMint: "So11111111111111111111111111111111111111112",
      },
    ],
    news: [
      {
        title: "Solana DEX volume leads weekly on-chain spot settlement",
        url: "https://www.coingecko.com/en/news/solana-dex-volume",
        sourceName: "CoinGecko",
        author: null,
        postedAt: observedAt - 2 * 3_600_000,
        relatedCoinIds: ["solana"],
      },
      {
        title: "Unsafe headline link must be omitted",
        url: "http://example.com/insecure",
        sourceName: "Unsafe",
        author: null,
        postedAt: observedAt - 60_000,
        relatedCoinIds: [],
      },
    ],
    observedAt,
    source: "coingecko",
  };
}

describe("HomePage", () => {
  it("renders the storefront fail-closed before market data arrives, with zero inline styles", () => {
    const html = markup(
      <ApiProvider>
        <HomePage />
      </ApiProvider>,
    );

    expect(html).toContain("Today&#x27;s Stats");
    expect(html).toContain("tokens to swap");
    expect(html).toContain("liquidity sources");
    expect(html).toContain("24h volume");
    expect(html).toContain("Pennysia fee");
    expect(html).toContain("fill-quality audit");
    expect(html).toContain('href="/category/token"');
    expect(html).toContain('href="/providers"');
    expect(html).toContain('href="/methodology"');
    expect(html).toContain('href="/how-it-works#fees"');
    expect(html).toContain('href="/report"');

    // 7-card Hero carousel & PromoShell strips
    expect(html).toContain("Market pulse &amp; sentiment");
    expect(html).toContain("Market pulse");
    expect(html).toContain("Biggest moves");
    expect(html).toContain("On the move");
    expect(html).toContain("Trending &amp; Solana pools");
    expect(html).toContain("Market news");
    expect(html).toContain("Featured token");
    expect(html).toContain("Trending now");
    expect(html).toContain("Liquidity &amp; Perps");
    expect(html).toContain("Sources compete");
    expect(html).toContain("3 · 199 mkts");
    expect(html).toContain("Fill-Quality Audit");
    expect(html).toContain("Trade SOL →");
    expect(html).toContain("Audit a wallet →");
    expect(html).toContain("All news &amp; markets →");

    // Vertical section rhythm (no SectorIndexStrip)
    expect(html).not.toContain("Sector indices");
    const heroIdx = html.indexOf("Today&#x27;s Stats");
    const catIdx = html.indexOf("Shop by category");
    const bundleIdx = html.indexOf("Curated Bundles");
    const exploreIdx = html.indexOf('id="explore"');
    const trustIdx = html.indexOf("Built to be relied on");
    expect(heroIdx).toBeGreaterThan(-1);
    expect(catIdx).toBeGreaterThan(heroIdx);
    expect(bundleIdx).toBeGreaterThan(catIdx);
    expect(exploreIdx).toBeGreaterThan(bundleIdx);
    expect(trustIdx).toBeGreaterThan(exploreIdx);

    // Category cards (all 8 real categories)
    expect(html).toContain("Shop by category");
    expect(html).toContain('href="/category/token"');
    expect(html).toContain('href="/category/stablecoin"');
    expect(html).toContain('href="/category/wrapped"');
    expect(html).toContain('href="/category/lst"');
    expect(html).toContain('href="/category/meme"');
    expect(html).toContain('href="/category/stock"');
    expect(html).toContain('href="/category/fund"');
    expect(html).toContain('href="/category/commodity"');

    // Bundles rail
    expect(html).toContain("Mag 7 bundle");
    expect(html).toContain('href="/category/stock#bundle-mag7"');
    expect(html).toContain('href="/category/token#bundle"');

    // Markets section (centered heading without count badge, 9 category pills, compact icon tools)
    expect(html).toContain(">Markets<");
    expect(html).not.toContain("67 tokens");
    expect(html).toContain("Show more markets");
    expect(html).toContain('aria-label="Search markets"');
    expect(html).toContain('aria-label="Sort: Market cap"');
    expect(html).toContain('aria-label="Grid view"');
    expect(html).toContain('aria-label="List view"');
    expect(html).toContain('href="/t/SOL"');

    // Trust section
    expect(html).toContain("Built to be relied on");
    expect(html).toContain("Every provider competes");
    expect(html).toContain("Rankings aren&#x27;t for sale");
    expect(html).toContain("Your wallet only signs");
    expect(html).toContain("No Pennysia fee");

    // Missing prices/volumes fail closed as em dashes
    expect(html).toContain("—");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("StorefrontView", () => {
  it("renders live market stats, intelligence deck, active providers, and DotSpark charts", () => {
    const html = markup(
      <StorefrontView
        market={sampleMarket()}
        meta={sampleMeta()}
        intelligence={sampleIntelligence()}
      />,
    );

    expect(html).toContain("$1.73T");
    expect(html).toContain("SOL 65% bullish");
    expect(html).toContain("4.2%");
    expect(html).toContain("$11.4B");
    expect(html).toContain("$135B");
    expect(html).toContain("$184.50");
    expect(html).toContain("High $123.20 · Low $100.00");
    expect(html).toContain("Volume 24h");
    expect(html).toContain("Market cap");
    expect(html).toContain("24h high");
    expect(html).toContain("24h low");
    expect(html).toContain("4/15");
    expect(html).toContain("12");
    expect(html).toContain("3 · 199 mkts");
    expect(html).toContain("2 up");
    expect(html).toContain("2 down");
    expect(html).toContain("Top gainers");
    expect(html).toContain("Top decliners");
    expect(html).toContain('href="/t/DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7"');
    expect(html).toContain('href="/markets#movers"');
    expect(html).toContain("SOL / USDC");
    expect(html).toContain("68% B");
    expect(html).toContain("Solana DEX volume leads weekly on-chain spot settlement");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("2h ago");
    expect(html).not.toContain("Unsafe headline link must be omitted");
    expect(html).toContain('href="/markets"');
    expect(html).toContain('role="img"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("HeroIntelCards helpers", () => {
  it("resolves Solana token paths before falling back and formats relative ages", () => {
    expect(
      resolveIntelTokenHref({ reviewedSymbol: "JUP", solanaMint: "mint1" }, "/markets#movers"),
    ).toBe("/t/JUP");
    expect(
      resolveIntelTokenHref({ reviewedSymbol: null, solanaMint: "mint1" }, "/markets#movers"),
    ).toBe("/t/mint1");
    expect(
      resolveIntelTokenHref({ reviewedSymbol: null, solanaMint: null }, "/markets#movers"),
    ).toBe("/markets#movers");

    const now = 1_740_000_000_000;
    expect(formatRelativeAge(now - 30_000, now)).toBe("just now");
    expect(formatRelativeAge(now - 15 * 60_000, now)).toBe("15m ago");
    expect(formatRelativeAge(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelativeAge(now - 2 * 86_400_000, now)).toBe("2d ago");
    expect(formatRelativeAge(null, now)).toBe("");
  });
});

describe("Explore", () => {
  it("renders the tabular list view with all columns and links to /t/[symbol]", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    const html = markup(<Explore tokens={tokens} initialView="list" />);

    expect(html).toContain("<table");
    expect(html).toContain(">Token<");
    expect(html).toContain(">Price<");
    expect(html).toContain(">24h<");
    expect(html).toContain(">7d<");
    expect(html).toContain(">24h Volume<");
    expect(html).toContain(">Market Cap<");
    expect(html).toContain(">7d Trend<");
    expect(html).toContain(">Watchlist<");
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain("$184.50");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("filters by category, search, and watchlist and sorts missing values last", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    const solMint = tokens.find((t) => t.symbol === "SOL")?.mint ?? "";

    const byCap = filterAndSortTokens(tokens, "all", "", "mcap", new Set());
    expect(byCap[0]?.symbol).toBe("SOL");
    expect(byCap[1]?.symbol).toBe("USDC");
    expect(byCap.at(-1)?.marketCapUsd).toBeNull();

    const stables = filterAndSortTokens(tokens, "stable", "", "name", new Set());
    expect(stables.map((t) => t.symbol)).toEqual([
      "CASH",
      "EURC",
      "USDG",
      "JupUSD",
      "PYUSD",
      "USDT",
      "USDC",
      "USDS",
      "USD1",
    ]);

    const search = filterAndSortTokens(tokens, "all", "bonk", "mcap", new Set());
    expect(search.map((t) => t.symbol)).toEqual(["BONK", "USELESS"]);

    const watched = filterAndSortTokens(tokens, "watchlist", "", "mcap", new Set([solMint]));
    expect(watched.map((t) => t.symbol)).toEqual(["SOL"]);

    const gainers = filterAndSortTokens(tokens, "all", "", "gainers");
    expect(gainers.map((t) => t.symbol)).toEqual(["JUP", "SOL"]);

    const losers = filterAndSortTokens(tokens, "all", "", "losers");
    expect(losers.map((t) => t.symbol)).toEqual(["BONK", "RAY"]);
  });
});

describe("selectFeaturedTokens", () => {
  it("picks top 3 non-stables by 24h volume when available, else SOL, JUP, RAY", () => {
    const empty = enrichTokens(REVIEWED_TOKENS);
    expect(selectFeaturedTokens(empty).map((t) => t.symbol)).toEqual(["SOL", "JUP", "RAY"]);

    const live = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    expect(selectFeaturedTokens(live).map((t) => t.symbol)).toEqual(["SOL", "JUP", "BONK"]);
  });
});
