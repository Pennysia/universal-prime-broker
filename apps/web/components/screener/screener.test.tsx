import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { ScreenerDeepIntel } from "./ScreenerDeepIntel";
import { ScreenerTerminal } from "./ScreenerTerminal";
import {
  buildCoinsScreenerApiUrl,
  DEFAULT_COINS_FILTERS,
  type MegafilterCoinWire,
} from "./screener-coins-types";
import { SCREENER_PRESETS } from "./screener-presets";
import {
  buildScreenerApiUrl,
  type ScreenedPoolWire,
  summarizeScreenedPools,
} from "./screener-types";
import { DEFAULT_TOKEN_FILTERS, filterAndSortUniverseTokens } from "./screener-universe-filter";

const SAMPLE_POOLS: readonly ScreenedPoolWire[] = [
  {
    poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
    name: "SOL / USDC",
    dex: "orca",
    priceUsd: 185.4,
    change5mPct: 0.3,
    change1hPct: 5.5,
    change6hPct: 2.1,
    change24hPct: 7.4,
    volume24hUsd: 45_000_000,
    reserveUsd: 15_000_000,
    fdvUsd: 88_000_000_000,
    marketCapUsd: 82_000_000_000,
    buys24h: 6800,
    sells24h: 3200,
    buyers24h: 3000,
    sellers24h: 1800,
    poolCreatedAt: "2024-01-01T00:00:00Z",
    baseTokenMint: "So11111111111111111111111111111111111111112",
    quoteTokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    reviewedSymbol: "SOL",
    buyPressurePct: 68,
    turnoverRatio: 3,
    ageHours: 500,
    signals: [
      { code: "buy_flow", label: "Buy flow", tone: "positive" },
      { code: "deep_liq", label: "Deep liq", tone: "positive" },
    ],
  },
];

describe("Solana Trading Screener page and pure filter helpers", () => {
  it("builds normalized API URLs for presets and custom filters", () => {
    const first = SCREENER_PRESETS[0];
    expect(first).toBeDefined();
    if (!first) return;
    const url = buildScreenerApiUrl(first.defaults);
    expect(url).toContain("/api/v1/market/screener?");
    expect(url).toContain("preset=quality_momentum");
    expect(url).toContain("goodGtScore=true");
    expect(url).toContain("volMin=100000");
    expect(url).toContain("liqMin=50000");
    expect(url).toContain("hasSocial=false");

    const customUrl = buildScreenerApiUrl({
      ...first.defaults,
      preset: "trending_1h",
      sort: "h1_trending",
      quote: "usdc",
      hasSocial: true,
    });
    expect(customUrl).toContain("sort=h1_trending");
    expect(customUrl).toContain("quote=usdc");
    expect(customUrl).toContain("hasSocial=true");

    const summary = summarizeScreenedPools(SAMPLE_POOLS);
    expect(summary).toEqual({
      count: 1,
      totalVolume24hUsd: 45_000_000,
      totalReserveUsd: 15_000_000,
      avgBuyPressurePct: 68,
      signalCount: 2,
    });
  });

  it("renders pool screener mode with presets, KPIs, flow SVG, signals, Risk button, and zero inline styles", () => {
    const html = markup(<ScreenerTerminal initialPools={SAMPLE_POOLS} />);
    for (const text of [
      "Screener",
      "Quality Momentum",
      "Trending (1h)",
      "Fresh Launches (&lt;24h)",
      "Early Gems",
      "Filters",
      "1 per token",
      "Hide stables",
      "Actionable only",
      "Refresh",
      "Page 1 of 5",
      "Score (0–100)",
      "24h%",
      "SOL / USDC",
      "Buy flow",
      "Deep liq",
      "68%",
      "watchlist",
      "Risk",
      "Trade →",
      "Data provided by",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain(">1h<");
    expect(html).not.toContain("Gate fail");
    expect(html).not.toContain("Actionable · ");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("filters and sorts Solana ecosystem tokens accurately in Token Screener mode", () => {
    const tokens = [
      {
        mint: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        name: "Solana",
        tier: "reviewed" as const,
        decimals: 9,
        program: "spl-token" as const,
        logoUrl: null,
        coingeckoId: "solana",
        priceUsd: 185,
        change1hPct: 0.8,
        change24hPct: 6.5,
        change7dPct: 14.2,
        volume24hUsd: 4_000_000_000,
        marketCapUsd: 80_000_000_000,
        marketCapRank: 5,
        high24hUsd: 190,
        low24hUsd: 175,
        sparkline7d: [170, 175, 185],
        hasPerp: true,
        perpVenues: ["jupiter"],
        maxPerpLeverage: 50,
      },
      {
        mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        symbol: "BONK",
        name: "Bonk",
        tier: "ecosystem" as const,
        decimals: 5,
        program: "spl-token" as const,
        logoUrl: null,
        coingeckoId: "bonk",
        priceUsd: 0.00003,
        change1hPct: -1.1,
        change24hPct: -12.4,
        change7dPct: -5,
        volume24hUsd: 400_000_000,
        marketCapUsd: 2_000_000_000,
        marketCapRank: 55,
        high24hUsd: 0.000035,
        low24hUsd: 0.000028,
        sparkline7d: [3.2, 3.1, 3.0],
        hasPerp: false,
        perpVenues: [],
        maxPerpLeverage: null,
      },
    ];

    const hotOnly = filterAndSortUniverseTokens(tokens, {
      ...DEFAULT_TOKEN_FILTERS,
      hotTurnover: true,
    });
    expect(hotOnly.map((t) => t.symbol)).toEqual(["BONK"]);

    const perpsGainers = filterAndSortUniverseTokens(tokens, {
      ...DEFAULT_TOKEN_FILTERS,
      venue: "perps",
      move: "strong_gainers",
    });
    expect(perpsGainers.map((t) => t.symbol)).toEqual(["SOL"]);

    const html = markup(
      <ScreenerTerminal
        initialMode="tokens"
        initialPools={[]}
        initialUniverse={{
          tokens,
          reviewedCount: 1,
          ecosystemCount: 1,
          totalCount: 2,
          observedAt: 1_797_000_000_000,
          source: "coingecko",
        }}
      />,
    );
    expect(html).toContain("BONK");
    expect(html).toContain("SOL");
    expect(html).toContain("50x");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders on-demand Analyst Pro holder growth sparkline and top traders table with zero inline styles", () => {
    const html = markup(
      <ScreenerDeepIntel
        holdersChart={{
          days: "7",
          points: [
            { ts: 1_796_400_000_000, count: 10_000 },
            { ts: 1_797_000_000_000, count: 10_850 },
          ],
          earliestCount: 10_000,
          latestCount: 10_850,
          changePct: 8.5,
        }}
        topTraders={[
          {
            address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
            label: "Smart Whale",
            realizedPnlUsd: 42_500,
            unrealizedPnlUsd: -1_200,
            avgBuyPriceUsd: 0.85,
            avgSellPriceUsd: 1.12,
            totalBuyUsd: 150_000,
            totalSellUsd: 192_500,
            totalBuyCount: 14,
            totalSellCount: 9,
            explorerUrl: "https://solscan.io/account/9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
          },
        ]}
      />,
    );
    expect(html).toContain("7d Holders");
    expect(html).toContain("10,850");
    expect(html).toContain("+8.5%");
    expect(html).toContain("Top Traders (CoinGecko Onchain)");
    expect(html).toContain("Smart Whale");
    expect(html).toContain('preserveAspectRatio="none"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders Coins tab with filters, coin rows, Analyst-tier notice, and Onchain Category theme pills", () => {
    const url = buildCoinsScreenerApiUrl({
      ...DEFAULT_COINS_FILTERS,
      category: "solana-ecosystem",
      mcapMin: "100000000",
      fdvMin: "200000000",
      change24hMin: "5",
      order: "volume_desc",
      page: 2,
    });
    expect(url).toContain("/api/v1/market/coins-screener?");
    expect(url).toContain("category=solana-ecosystem");
    expect(url).toContain("mcapMin=100000000");
    expect(url).toContain("fdvMin=200000000");
    expect(url).toContain("change24hMin=5");
    expect(url).toContain("order=volume_desc");
    expect(url).toContain("page=2");

    const sampleCoin: MegafilterCoinWire = {
      id: "solana",
      symbol: "SOL",
      name: "Solana",
      logoUrl: null,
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
      lastUpdated: 1_797_000_000_000,
    };

    const coinsHtml = markup(
      <ScreenerTerminal
        initialMode="coins"
        initialPools={[]}
        initialCoins={{
          coins: [sampleCoin],
          order: "market_cap_desc",
          page: 1,
          tierRequired: null,
          observedAt: 1_797_000_000_000,
          reason: null,
        }}
      />,
    );
    expect(coinsHtml).toContain('role="tab" aria-selected="true"');
    expect(coinsHtml).toContain(">Tokens<");
    expect(coinsHtml).not.toContain(">Coins<");
    expect(coinsHtml).not.toContain(">Tokens (200+)<");
    expect(coinsHtml).toContain("Global Megafilter");
    expect(coinsHtml).toContain("Min MCap");
    expect(coinsHtml).toContain("Min FDV");
    expect(coinsHtml).toContain("Min 24h Vol");
    expect(coinsHtml).toContain("Min 24h %");
    expect(coinsHtml).toContain('href="/t/SOL"');
    expect(coinsHtml).toContain("Solana");
    expect(coinsHtml).not.toMatch(/ style\s*=/);

    const gatedHtml = markup(
      <ScreenerTerminal
        initialMode="coins"
        initialPools={[]}
        initialCoins={{
          coins: [],
          order: "market_cap_desc",
          page: 1,
          tierRequired: "analyst",
          observedAt: 1_797_000_000_000,
          reason: "plan_error",
        }}
      />,
    );
    expect(gatedHtml).toContain("Analyst tier required");
    expect(gatedHtml).not.toMatch(/ style\s*=/);

    const pillsHtml = markup(
      <ScreenerTerminal
        initialMode="pools"
        initialPools={SAMPLE_POOLS}
        initialCategories={[
          {
            id: "pump-fun",
            name: "Pump.fun",
            description: "Graduated launches",
            volume24hUsd: 95_000_000,
            reserveUsd: 12_000_000,
            fdvUsd: 400_000_000,
            txCount24h: 120_000,
            volumeChange1hPct: 5.4,
            volumeChange24hPct: 22.1,
          },
        ]}
      />,
    );
    expect(pillsHtml).toContain("Themes");
    expect(pillsHtml).toContain("All Pools");
    expect(pillsHtml).toContain("Pump.fun");
    expect(pillsHtml).toContain("<select");
    expect(pillsHtml).not.toMatch(/ style\s*=/);
  });
});
