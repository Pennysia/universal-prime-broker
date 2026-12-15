import { describe, expect, it } from "vitest";
import { metadata as newsMetadata } from "../../app/news/page";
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
  buildMarketsUrl,
  MarketsHub,
  parseMarketsNewsFeedFromUrl,
  parseMarketsSectionFromUrl,
} from "./MarketsHub";
import { resolveLegacyNewsRedirect } from "./markets-url";
import { NewsScreen } from "./NewsScreen";
import type { LaunchpadToken } from "./types";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const ECO_MINT = "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs";
const POOL_ADDR = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const NOW = 1_760_000_000_000;

function makeNewTokens(count: number): readonly LaunchpadToken[] {
  return Array.from({ length: count }, (_, idx) => ({
    mint: `${ECO_MINT.slice(0, 38)}n${idx}`,
    symbol: `NEW${idx + 1}`,
    name: `New Token ${idx + 1}`,
    poolAddress: `${POOL_ADDR.slice(0, 36)}n${idx}`,
    dex: "pumpswap",
    program: "spl-token",
    priceUsd: "0.0125",
    liquidityUsd: 85_000 - idx * 5_000,
    volume24hUsd: 240_000,
    fdvUsd: 1_200_000,
    top10HoldersPct: 18,
    mintAuthority: null,
    freezeAuthority: null,
    extensions: null,
    advisoryStatus: "none",
    createdAt: NOW - (idx + 1) * 600_000,
    observedAt: NOW,
    fetchedAt: NOW,
    source: { id: "geckoterminal", endpoint: "new_pools" },
    gates: { passed: true, grade: "pass", flags: [], reasons: [] },
  }));
}

function makeNews(count: number): MarketIntelligenceWire["news"] {
  const base = Array.from({ length: count }, (_, idx) => ({
    title: `Story ${idx + 1} headline`,
    url: `https://www.coingecko.com/en/news/story-${idx + 1}`,
    imageUrl:
      idx === 0
        ? "https://assets.coingecko.com/articles/images/solana-cover.jpg"
        : idx === 1
          ? "https://evil.example.com/tracker.png"
          : "https://assets.coingecko.com/articles/images/grid-cover.jpg",
    sourceName: idx % 2 === 0 ? "CoinGecko News" : "Decrypt",
    author: "Editorial",
    postedAt: NOW - (idx + 1) * 30 * 60_000,
    relatedCoinIds: ["solana"],
  }));
  return [
    ...base,
    {
      title: "Unsafe protocol link should be dropped",
      url: "javascript:alert(1)",
      imageUrl: null,
      sourceName: "Bad",
      author: null,
      postedAt: NOW,
      relatedCoinIds: [],
    },
  ];
}

function makePools(count: number): MarketIntelligenceWire["trendingPools"] {
  return Array.from({ length: count }, (_, idx) => ({
    poolAddress: `${POOL_ADDR.slice(0, 36)}p${idx}`,
    name: idx === 0 ? "SOL / USDC" : `POOL${idx + 1} / USDC`,
    dex: "raydium",
    priceUsd: 185.48,
    change24hPct: 4.1,
    volume24hUsd: 98_000_000 - idx * 1_000_000,
    reserveUsd: 42_000_000,
    buys24h: 1200,
    sells24h: 800,
    baseTokenMint: SOL_MINT,
  }));
}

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
  gainers: [],
  losers: [],
  trending: { coins: [], categories: [] },
  trendingPools: makePools(8),
  sectors: [],
  news: makeNews(6),
  observedAt: NOW,
  source: "coingecko",
};

const SAMPLE_UNIVERSE: TokenUniverseWire = {
  totalCount: 12,
  reviewedCount: 2,
  ecosystemCount: 10,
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
      maxPerpLeverage: 20,
    },
    ...Array.from({ length: 11 }, (_, idx) => ({
      mint: `${ECO_MINT.slice(0, 38)}t${idx}`,
      symbol: `ECO${idx + 1}`,
      name: `Eco Token ${idx + 1}`,
      tier: "ecosystem" as const,
      decimals: null,
      program: null,
      coingeckoId: `eco-${idx + 1}`,
      logoUrl: null,
      priceUsd: 0.42,
      change1hPct: -0.2,
      change24hPct: -8.3,
      change7dPct: 5.5,
      marketCapUsd: 24_000_000 - idx * 100_000,
      marketCapRank: 210 + idx,
      volume24hUsd: 12_000_000,
      high24hUsd: 0.46,
      low24hUsd: 0.4,
      sparkline7d: [0.4, 0.45, 0.42],
      hasPerp: false,
      perpVenues: [],
    })),
  ],
};

describe("/markets tabbed subpages & /news editorial page", () => {
  it("formats relative ages, validates URLs & cover images, and parses/builds section URLs", () => {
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
    if (second !== undefined) expect(universeTokenHref(second)).toBe(`/t/${second.mint}`);

    expect(parseMarketsSectionFromUrl("?tab=discover", "")).toBe("overview");
    expect(parseMarketsSectionFromUrl("?tab=universe", "")).toBe("overview");
    expect(parseMarketsSectionFromUrl("?tab=rwa", "")).toBe("overview");
    expect(parseMarketsSectionFromUrl("?tab=markets&section=pools", "")).toBe("pools");
    expect(parseMarketsSectionFromUrl("?tab=markets&section=screener", "")).toBe("pools");
    expect(parseMarketsSectionFromUrl("?tab=news", "")).toBe("news");
    expect(parseMarketsSectionFromUrl("?tab=insights", "")).toBe("news");
    expect(parseMarketsSectionFromUrl("?tab=articles", "")).toBe("articles");
    expect(parseMarketsSectionFromUrl("", "#discover")).toBe("overview");
    expect(parseMarketsSectionFromUrl("", "#universe")).toBe("overview");
    expect(parseMarketsSectionFromUrl("", "#rwa")).toBe("overview");
    expect(parseMarketsSectionFromUrl("", "#pools")).toBe("pools");
    expect(parseMarketsSectionFromUrl("", "#trending")).toBe("overview");
    expect(parseMarketsSectionFromUrl("", "#news")).toBe("news");
    expect(parseMarketsSectionFromUrl("", "#insights")).toBe("news");
    expect(parseMarketsSectionFromUrl("", "#articles")).toBe("articles");
    expect(parseMarketsSectionFromUrl("?tab=invalid", "")).toBeNull();
    expect(parseMarketsNewsFeedFromUrl("?tab=news&feed=insights", "")).toBe("insights");
    expect(parseMarketsNewsFeedFromUrl("?tab=insights", "")).toBe("insights");
    expect(parseMarketsNewsFeedFromUrl("?tab=news", "#insights")).toBe("insights");
    expect(parseMarketsNewsFeedFromUrl("?tab=news", "")).toBe("all");
    expect(buildMarketsUrl("overview")).toBe("/explore?tab=markets");
    expect(buildMarketsUrl("pools")).toBe("/explore?tab=markets&section=pools");
    expect(buildMarketsUrl("news")).toBe("/explore?tab=markets&section=news");
    expect(buildMarketsUrl("news", "insights")).toBe(
      "/explore?tab=markets&section=news&feed=insights",
    );
    expect(buildMarketsUrl("articles")).toBe("/explore?tab=markets&section=articles");
  });

  it("renders each /markets tab as an isolated subpage with Explore-style tablist semantics and zero inline styles", () => {
    const overviewHtml = markup(
      <MarketsHub
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        initialNewTokens={makeNewTokens(7)}
        nowMs={NOW}
      />,
    );
    // Explore-style section tablist (Discover, Universe & RWAs removed as redundant with /explore)
    expect(overviewHtml).toContain('role="tablist"');
    expect(overviewHtml).toContain('role="tabpanel"');
    expect(overviewHtml).toContain(">Overview</button>");
    expect(overviewHtml).not.toContain(">Discover</button>");
    expect(overviewHtml).not.toContain(">Universe</button>");
    expect(overviewHtml).not.toContain(">RWAs</button>");
    expect(overviewHtml).toContain(">DEX Pools</button>");
    expect(overviewHtml).toContain(">Treasuries</button>");
    expect(overviewHtml).toContain(">Calendar</button>");
    expect(overviewHtml).toContain(">News</button>");
    expect(overviewHtml).toContain(">Articles</button>");
    expect(overviewHtml).toContain('id="overview"');
    expect(overviewHtml).toContain("Market map");
    expect(overviewHtml).not.toContain('id="universe"');
    expect(overviewHtml).not.toContain('id="pools"');
    expect(overviewHtml).not.toContain('id="news"');
    expect(overviewHtml).not.toMatch(/ style\s*=/);

    const poolsHtml = markup(
      <MarketsHub
        initialSection="pools"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(poolsHtml).toContain('id="pools"');
    expect(poolsHtml).toContain("Pool Screener");
    expect(poolsHtml).toContain("Top &amp; Trending");
    expect(poolsHtml).toContain("Decision Log (0)");
    expect(poolsHtml).not.toContain('id="overview"');
    expect(poolsHtml).not.toMatch(/ style\s*=/);

    const topPoolsHtml = markup(
      <MarketsHub
        initialSection="pools"
        initialPoolsView="top"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(topPoolsHtml).toContain("SOL / USDC");
    expect(topPoolsHtml).toContain("1200B / 800S");
    expect(topPoolsHtml).toContain("POOL8 / USDC");
    expect(topPoolsHtml).not.toMatch(/ style\s*=/);

    const calendarHtml = markup(
      <MarketsHub
        initialSection="calendar"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(calendarHtml).toContain('id="markets-panel-calendar"');
    expect(calendarHtml).not.toContain('id="overview"');
    expect(calendarHtml).not.toMatch(/ style\s*=/);

    const newsHtml = markup(
      <MarketsHub
        initialSection="news"
        initialIntelligence={SAMPLE_INTEL}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(newsHtml).toContain('id="news"');
    expect(newsHtml).toContain(">All News</button>");
    expect(newsHtml).toContain(">AI Insights</button>");
    expect(newsHtml).toContain(">CoinGecko News</button>");
    expect(newsHtml).toContain(">Decrypt</button>");
    expect(newsHtml).not.toContain('href="/news"');
    expect(newsHtml).toContain("Story 1 headline");
    expect(newsHtml).toContain("Story 6 headline");
    expect(newsHtml).not.toContain("evil.example.com");
    expect(newsHtml).not.toContain("javascript:alert(1)");
    expect(newsHtml).not.toContain('id="overview"');
    expect(newsHtml).not.toMatch(/ style\s*=/);

    const articlesHtml = markup(
      <MarketsHub
        initialSection="articles"
        initialIntelligence={{
          ...SAMPLE_INTEL,
          articles: [
            {
              title: "What Are Solana Token Accounts",
              url: "https://www.coingecko.com/learn/what-are-solana-token-accounts",
              imageUrl: "https://coin-images.coingecko.com/posts/images/1/large/sol.png",
              sourceName: "CoinGecko",
              author: "CoinGecko Research",
              postedAt: NOW - 86_400_000,
              relatedCoinIds: ["solana"],
            },
            {
              title: "What Are Solana Token Accounts",
              url: "https://www.coingecko.com/learn/what-are-solana-token-accounts",
              imageUrl: "https://evil.example.com/dup.png",
              sourceName: "CoinGecko",
              author: null,
              postedAt: NOW - 86_400_000,
              relatedCoinIds: ["solana"],
            },
          ],
        }}
        initialUniverse={SAMPLE_UNIVERSE}
        nowMs={NOW}
      />,
    );
    expect(articlesHtml).toContain('id="articles"');
    expect(articlesHtml).toContain("What Are Solana Token Accounts");
    expect(articlesHtml).toContain("CoinGecko · CoinGecko Research");
    expect(articlesHtml).toContain('href="/t/SOL"');
    expect(articlesHtml).not.toContain("evil.example.com");
    expect(articlesHtml).not.toMatch(/ style\s*=/);
  });

  it("redirects legacy /news URLs into Explore Market Data tabs and excludes retired /markets from sitemap", () => {
    expect(resolveLegacyNewsRedirect()).toBe("/explore?tab=markets&section=news");
    expect(resolveLegacyNewsRedirect("insights")).toBe(
      "/explore?tab=markets&section=news&feed=insights",
    );
    expect(resolveLegacyNewsRedirect("articles")).toBe("/explore?tab=markets&section=articles");
    expect(newsMetadata.title).toContain("Crypto news");

    const newsHtml = markup(<NewsScreen initialIntelligence={SAMPLE_INTEL} nowMs={NOW} />);
    expect(newsHtml).toContain(">All</button>");
    expect(newsHtml).toContain(">CoinGecko News</button>");
    expect(newsHtml).toContain(">Decrypt</button>");
    expect(newsHtml).toContain("Story 1 headline");
    expect(newsHtml).toContain("Story 6 headline");
    expect(newsHtml).toContain("https://assets.coingecko.com/articles/images/solana-cover.jpg");
    expect(newsHtml).not.toContain("evil.example.com");
    expect(newsHtml).not.toContain("javascript:alert(1)");
    expect(newsHtml).not.toMatch(/ style\s*=/);

    const urls = new Set(sitemap().map((e) => e.url));
    expect(urls.has("https://pennysia.com/explore")).toBe(true);
    expect(urls.has("https://pennysia.com/markets")).toBe(false);
  });
});
