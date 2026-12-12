import { describe, expect, it } from "vitest";
import MarketsPage, { metadata as marketsMetadata } from "../../app/markets/page";
import sitemap from "../../app/sitemap";
import { markup } from "../../lib/ui/testing";
import {
  formatRelativeAge,
  type MarketIntelligenceWire,
  moverTokenHref,
  safeHttpsHref,
  safeNewsImageUrl,
  type TokenUniverseWire,
  universeTokenHref,
} from "./intelligence-types";
import {
  MARKETS_TAB_EVENT,
  MarketsHub,
  parseMarketsTabEventDetail,
  parseMarketsTabFromUrl,
} from "./MarketsHub";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const ECO_MINT = "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs";
const POOL_ADDR = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const NOW = 1_760_000_000_000;

const SAMPLE_INTEL: MarketIntelligenceWire = {
  global: {
    totalMarketCapUsd: 1_730_000_000_000,
    totalVolume24hUsd: 84_500_000_000,
    marketCapChange24hPct: 2.45,
    btcDominancePct: 54.1,
    ethDominancePct: 12.8,
    solDominancePct: 1.92,
    activeCryptocurrencies: 14_250,
    marketsCount: 1_120,
    observedAt: NOW,
  },
  defi: {
    defiMarketCapUsd: 92_000_000_000,
    tradingVolume24hUsd: 8_400_000_000,
    defiDominancePct: 5.3,
    topCoinName: "Hyperliquid",
    observedAt: NOW,
  },
  solSentiment: { upPct: 65.12, downPct: 34.88 },
  gainers: [
    {
      id: "solana",
      symbol: "SOL",
      name: "Solana",
      logoUrl: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
      priceUsd: 185.5,
      change24hPct: 12.4,
      volume24hUsd: 4_200_000_000,
      marketCapRank: 5,
      solanaMint: SOL_MINT,
      reviewedSymbol: "SOL",
    },
  ],
  losers: [
    {
      id: "eco-coin",
      symbol: "ECO",
      name: "Eco Token",
      logoUrl: null,
      priceUsd: 0.42,
      change24hPct: -8.3,
      volume24hUsd: 12_000_000,
      marketCapRank: 210,
      solanaMint: ECO_MINT,
      reviewedSymbol: null,
    },
  ],
  trending: {
    coins: [
      {
        id: "solana",
        symbol: "SOL",
        name: "Solana",
        logoUrl: null,
        priceUsd: 185.5,
        change24hPct: 4.18,
        marketCapRank: 5,
        solanaMint: SOL_MINT,
        reviewedSymbol: "SOL",
      },
    ],
    categories: [
      {
        id: "solana-ecosystem",
        name: "Solana Ecosystem",
        marketCapUsd: 180_000_000_000,
        change24hPct: 3.1,
        volume24hUsd: 9_100_000_000,
      },
    ],
  },
  trendingPools: [
    {
      poolAddress: POOL_ADDR,
      name: "SOL / USDC",
      dex: "raydium",
      priceUsd: 185.48,
      change24hPct: 4.1,
      volume24hUsd: 98_000_000,
      reserveUsd: 42_000_000,
      buys24h: 1200,
      sells24h: 800,
      baseTokenMint: SOL_MINT,
    },
  ],
  sectors: [
    {
      id: "solana-ecosystem",
      name: "Solana Ecosystem",
      marketCapUsd: 180_000_000_000,
      change24hPct: 3.1,
      volume24hUsd: 9_100_000_000,
      top3Logos: ["https://coin-images.coingecko.com/coins/images/4128/small/solana.png"],
    },
  ],
  news: [
    {
      title: "Solana DEX volume reaches weekly high",
      url: "https://www.coingecko.com/en/news/solana-dex",
      imageUrl: "https://assets.coingecko.com/articles/images/solana-cover.jpg",
      sourceName: "CoinGecko News",
      author: "Editorial",
      postedAt: NOW - 45 * 60_000,
      relatedCoinIds: ["solana", "jupiter"],
    },
    {
      title: "Second editorial story with fallback cover",
      url: "https://www.coingecko.com/en/news/second-story",
      imageUrl: "https://evil.example.com/tracker.png",
      sourceName: "Decrypt",
      author: "Staff",
      postedAt: NOW - 90 * 60_000,
      relatedCoinIds: ["bitcoin"],
    },
    {
      title: "Unsafe protocol link should be dropped",
      url: "javascript:alert(1)",
      imageUrl: null,
      sourceName: "Bad",
      author: null,
      postedAt: NOW,
      relatedCoinIds: [],
    },
  ],
  observedAt: NOW,
  source: "coingecko",
};

const SAMPLE_UNIVERSE: TokenUniverseWire = {
  totalCount: 215,
  reviewedCount: 67,
  ecosystemCount: 148,
  observedAt: NOW,
  source: "coingecko",
  tokens: [
    {
      mint: SOL_MINT,
      symbol: "SOL",
      name: "Solana",
      tier: "reviewed",
      decimals: 9,
      program: "spl-token",
      coingeckoId: "solana",
      logoUrl: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png",
      priceUsd: 185.5,
      change1hPct: 0.4,
      change24hPct: 4.18,
      change7dPct: 11.2,
      marketCapUsd: 88_000_000_000,
      marketCapRank: 5,
      volume24hUsd: 4_200_000_000,
      high24hUsd: 189.2,
      low24hUsd: 177.1,
      sparkline7d: [165, 172, 180, 185.5],
      hasPerp: true,
      perpVenues: ["pacifica", "phoenix", "jupiter_perps"],
    },
    {
      mint: ECO_MINT,
      symbol: "ECO",
      name: "Eco Token",
      tier: "ecosystem",
      decimals: null,
      program: null,
      coingeckoId: "eco-coin",
      logoUrl: null,
      priceUsd: 0.42,
      change1hPct: -0.2,
      change24hPct: -8.3,
      change7dPct: 5.5,
      marketCapUsd: 24_000_000,
      marketCapRank: 210,
      volume24hUsd: 12_000_000,
      high24hUsd: 0.46,
      low24hUsd: 0.4,
      sparkline7d: [0.4, 0.45, 0.42],
      hasPerp: false,
      perpVenues: [],
    },
  ],
};

describe("/markets tabbed CoinGecko Intelligence Hub", () => {
  it("formats relative ages, validates https URLs & CoinGecko cover images, and maps token links", () => {
    expect(formatRelativeAge(NOW - 30 * 60_000, NOW)).toBe("30m ago");
    expect(formatRelativeAge(NOW - 3 * 3_600_000, NOW)).toBe("3h ago");
    expect(safeHttpsHref("https://coingecko.com/news")).toBe("https://coingecko.com/news");
    expect(safeHttpsHref("javascript:alert(1)")).toBeNull();
    expect(safeNewsImageUrl("https://assets.coingecko.com/articles/images/a.jpg")).toBe(
      "https://assets.coingecko.com/articles/images/a.jpg",
    );
    expect(safeNewsImageUrl("https://evil.example.com/x.jpg")).toBeNull();
    expect(moverTokenHref({ reviewedSymbol: "SOL", solanaMint: SOL_MINT })).toBe("/t/SOL");
    expect(moverTokenHref({ reviewedSymbol: null, solanaMint: ECO_MINT })).toBe(`/t/${ECO_MINT}`);
    const [first, second] = SAMPLE_UNIVERSE.tokens;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first !== undefined) expect(universeTokenHref(first)).toBe("/t/SOL");
    if (second !== undefined) expect(universeTokenHref(second)).toBe(`/t/${ECO_MINT}`);

    expect(parseMarketsTabFromUrl("?tab=news", "")).toBe("news");
    expect(parseMarketsTabFromUrl("?tab=universe", "#news")).toBe("universe");
    expect(parseMarketsTabFromUrl("?tab=pools", "")).toBe("pools");
    expect(parseMarketsTabFromUrl("", "#news")).toBe("news");
    expect(parseMarketsTabFromUrl("", "#trending")).toBe("pools");
    expect(parseMarketsTabFromUrl("", "#movers")).toBe("pools");
    expect(parseMarketsTabFromUrl("", "#universe")).toBe("universe");
    expect(parseMarketsTabFromUrl("?tab=invalid", "")).toBeNull();
    expect(MARKETS_TAB_EVENT).toBe("upb:markets-tab");
    expect(parseMarketsTabEventDetail("news")).toBe("news");
    expect(parseMarketsTabEventDetail("overview")).toBe("overview");
    expect(parseMarketsTabEventDetail("bogus")).toBeNull();
    expect(parseMarketsTabEventDetail(null)).toBeNull();
  });

  it("renders sleek underline tabs and switches cleanly across Overview, Universe, DEX Pools, and News photo room", () => {
    const overviewHtml = markup(
      <MarketsHub
        initialTab="overview"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(overviewHtml).toContain('role="tablist"');
    expect(overviewHtml).toContain(">Overview</button>");
    expect(overviewHtml).toContain(">Universe</button>");
    expect(overviewHtml).toContain(">DEX Pools</button>");
    expect(overviewHtml).toContain(">News</button>");
    expect(overviewHtml).toContain("Market map");
    expect(overviewHtml).not.toContain("65.1% Bullish");
    expect(overviewHtml).not.toMatch(/ style\s*=/);

    const universeHtml = markup(
      <MarketsHub
        initialTab="universe"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(universeHtml).toContain("$1.73T");
    expect(universeHtml).toContain("BTC 54.1%");
    expect(universeHtml).toContain("Hyperliquid");
    expect(universeHtml).toContain("65.1% Bullish");
    expect(universeHtml).toContain('href="/t/SOL"');
    expect(universeHtml).toContain(`href="/t/${ECO_MINT}"`);
    expect(universeHtml).toContain("Reviewed");
    expect(universeHtml).toContain("Ecosystem");
    expect(universeHtml).toContain("Perp");
    expect(universeHtml).not.toMatch(/ style\s*=/);

    const poolsHtml = markup(
      <MarketsHub
        initialTab="pools"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(poolsHtml).toContain("SOL / USDC");
    expect(poolsHtml).toContain("1200B / 800S");
    expect(poolsHtml).not.toContain("No live news articles");
    expect(poolsHtml).not.toMatch(/ style\s*=/);

    const newsHtml = markup(
      <MarketsHub
        initialTab="news"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(newsHtml).toContain("Crypto news");
    expect(newsHtml).toContain("Curated by CoinGecko News API");
    expect(newsHtml).toContain("Solana DEX volume reaches weekly high");
    expect(newsHtml).toContain("https://assets.coingecko.com/articles/images/solana-cover.jpg");
    expect(newsHtml).toContain("Read on CoinGecko News ↗");
    expect(newsHtml).toContain("Second editorial story with fallback cover");
    expect(newsHtml).not.toContain("evil.example.com");
    expect(newsHtml).not.toContain("javascript:alert(1)");
    expect(newsHtml).not.toMatch(/ style\s*=/);
  });

  it("renders /markets route page and includes /markets in sitemap.ts", () => {
    const html = markup(<MarketsPage />);
    expect(html).toContain('<main id="main" tabindex="-1">');
    expect(html).toContain('role="tablist"');
    expect(html).toContain("Market map");
    expect(marketsMetadata.title).toContain("Markets");
    expect(html).not.toMatch(/ style\s*=/);

    const urls = new Set(sitemap().map((e) => e.url));
    expect(urls.has("https://pennysia.com/markets")).toBe(true);
  });
});
