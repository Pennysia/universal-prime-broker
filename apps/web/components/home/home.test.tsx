import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import type { CentiBps, UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, formatCompactCount } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { Explore, filterAndSortTokens, pageSizeForLayout } from "./Explore";
import { selectFeaturedTokens } from "./FeaturedTokenCard";
import {
  formatRelativeAge,
  type HeroIntelligenceData,
  resolveIntelTokenHref,
} from "./HeroIntelCards";
import { buildNewsSlides, NEWS_LIMIT } from "./MarketNewsPanel";
import { StorefrontView } from "./Storefront";
import { TokenCard } from "./TokenCard";
import { nextListSort, sortTokensByColumn } from "./TokenList";

const SAMPLE_SPARK = Array.from({ length: 30 }, (_, i) => 100 + i * 0.8);
const DOWN_SPARK = Array.from({ length: 30 }, (_, i) => 120 - i * 0.6);

function sampleMarket(): MarketSnapshot {
  const bySym = new Map(REVIEWED_TOKENS.map((t) => [t.symbol, t]));
  const observedAt = 1_740_000_000_000 as UnixMs;
  const spec = [
    ["SOL", 184.5, 0.4, 4.25, 9.1, 88e9, 4.2e9, 188, 175, 3_800_000, 17_000_000, 60, SAMPLE_SPARK],
    ["JUP", 0.92, 0.1, 6.4, 12.2, 2.6e9, 310e6, 0.95, 0.86, 248_000, 4_400_000, 49, SAMPLE_SPARK],
    ["RAY", 3.45, -0.3, -2.15, -5.4, 1e9, 180e6, 3.6, 3.38, 88_900, 2_900_000, 36, DOWN_SPARK],
    [
      "USDC",
      1.0,
      0,
      0.01,
      0.02,
      42e9,
      6.5e9,
      1.001,
      0.999,
      2_300_000,
      50_000_000,
      null,
      SAMPLE_SPARK,
    ],
    [
      "BONK",
      0.000024,
      -0.9,
      -4.8,
      -8.1,
      1.8e9,
      240e6,
      0.000026,
      0.000023,
      31_600,
      3_800_000,
      42,
      DOWN_SPARK,
    ],
  ] as const;

  return {
    fetchedAt: observedAt,
    source: "coingecko",
    tokens: spec.flatMap((r) => {
      const tok = bySym.get(r[0]);
      return tok
        ? [
            {
              mint: tok.mint,
              priceUsd: r[1],
              change1hPct: r[2],
              change24hPct: r[3],
              change7dPct: r[4],
              marketCapUsd: r[5],
              volume24hUsd: r[6],
              volumeChange24hPct: r[0] === "SOL" ? 18.4 : r[0] === "BONK" ? -12.5 : null,
              high24hUsd: r[7],
              low24hUsd: r[8],
              holders: r[9],
              liquidityUsd: r[10],
              buySharePct: r[11],
              sparkline7d: r[12],
              observedAt,
            },
          ]
        : [];
    }),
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
      ...(["jupiter", "raydium", "raptor"] as const).map((id) => ({
        id,
        enabled: true,
        needsKey: false,
      })),
      { id: "zerox" as const, enabled: true, needsKey: true },
      ...(["titan", "okx", "dflow", "bitget", "binance", "hashflow", "liquidmesh"] as const).map(
        (id) => ({ id, enabled: false, needsKey: true }),
      ),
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
  const mover = (
    id: string,
    symbol: string,
    name: string,
    priceUsd: number,
    change24hPct: number,
    volume24hUsd: number,
    solanaMint: string | null = null,
    reviewedSymbol: string | null = null,
  ) => ({
    id,
    symbol,
    name,
    logoUrl: null,
    priceUsd,
    change24hPct,
    volume24hUsd,
    solanaMint,
    reviewedSymbol,
  });

  return {
    global: {
      totalMarketCapUsd: 1.73e12,
      totalVolume24hUsd: 82e9,
      marketCapChange24hPct: 2.35,
      btcDominancePct: 58.1,
      ethDominancePct: 11.4,
      solDominancePct: 4.2,
    },
    solSentiment: { upPct: 65.4, downPct: 34.6 },
    gainers: [
      mover(
        "jupiter-exchange-solana",
        "JUP",
        "Jupiter",
        0.92,
        14.5,
        310e6,
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        "JUP",
      ),
      mover(
        "ecosystem-mint",
        "DRIFT",
        "Drift",
        1.15,
        11.2,
        65e6,
        "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7",
      ),
      mover("bitcoin", "BTC", "Bitcoin", 95_000, 3.1, 24e9),
    ],
    losers: [
      mover(
        "bonk",
        "BONK",
        "Bonk",
        0.000024,
        -6.8,
        240e6,
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        "BONK",
      ),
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
        volume24hUsd: 42e6,
        reserveUsd: 18e6,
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

function hasAll(html: string, expected: readonly string[]) {
  for (const s of expected) expect(html).toContain(s);
}

describe("HomePage", () => {
  it("renders the storefront fail-closed before market data arrives, with zero inline styles", () => {
    const html = markup(
      <ApiProvider>
        <HomePage />
      </ApiProvider>,
    );

    hasAll(html, [
      "Pennysia — Solana Spot &amp; Perps Prime Broker",
      "Market pulse",
      "Global crypto cap",
      "24h spot volume",
      "SOL dominance",
      "Solana breadth",
      "Market health",
      ">Trending<",
      'href="/markets"',
      'href="/explore?tab=rankings#trending"',
      'aria-label="Show Featured token"',
      'aria-label="Show Top movers"',
      'aria-label="Show Trending &amp; pools"',
      'aria-label="Show Market news"',
      'aria-label="Show Liquidity &amp; Perps"',
      'aria-label="Market overview"',
      ">Categories<",
      ">Latest News<",
      'href="/markets?tab=news"',
      "Top Gainers",
      "Newly Listed",
      'width="28"',
      ...["token", "stable", "wrapped", "lst", "meme", "stock", "fund", "commodity"].map(
        (id) => `href="/explore?cat=${id}"`,
      ),
      "Mag 7 bundle",
      'href="/explore?tab=bundles#bundle-mag7"',
      'href="/explore?tab=bundles#bundle-token"',
      ">Explore tokens<",
      'href="/explore"',
      "Show more markets",
      'aria-label="Filter category"',
      'aria-haspopup="menu"',
      'aria-label="Search markets"',
      'aria-label="Sort: Market cap"',
      'aria-label="Grid view"',
      'aria-label="List view"',
      'href="/t/SOL"',
      "—",
    ]);
    expect(html).not.toContain("Built to be relied on");
    expect(html).not.toContain("Today&#x27;s Stats");
    expect(html).not.toContain("Sector indices");
    expect(html).not.toContain(">67 tokens<");
    expect(html).toContain("67 tokens · 43 sources");
    expect(html).not.toContain("All news");
    expect(html).not.toContain("Previous news page");
    expect(html).not.toContain("Next news page");
    expect(html).not.toContain(">Categories.<");
    expect(html).not.toContain(">News.<");
    expect(html).not.toMatch(/ style\s*=/);
    const order = [
      html.indexOf("Market pulse"),
      html.indexOf("Market health"),
      html.indexOf(">Categories<"),
      html.indexOf(">Bundles<"),
      html.indexOf("Curated Bundles"),
      html.indexOf(">Trending<"),
      html.indexOf("Top Gainers"),
      html.indexOf("Newly Listed"),
      html.indexOf('id="explore"'),
      html.indexOf(">Latest News<"),
    ];
    expect(order[0]).toBeGreaterThan(-1);
    for (let i = 1; i < order.length; i++) {
      expect(order[i]).toBeGreaterThan(order[i - 1] ?? -1);
    }
  });
});

describe("StorefrontView", () => {
  it("renders live HeroSpotlight pulse, normalized 7D chart, headlines, and Trending rail", () => {
    const html = markup(
      <StorefrontView
        market={sampleMarket()}
        meta={sampleMeta()}
        intelligence={sampleIntelligence()}
      />,
    );

    hasAll(html, [
      "$1.73T",
      "SOL 65% bullish",
      "4.2%",
      "$11.4B",
      "2 up",
      "2 down",
      ...["SOL", "JUP", "RAY", "BONK", "2h ago", "$4.20B vol", "$4.69B vol"],
      "7-day normalized return comparison:",
      "Solana DEX volume leads weekly on-chain spot settlement",
      'rel="noopener noreferrer"',
      ...['href="/markets"', 'href="/markets?tab=news"', 'role="img"'],
    ]);
    const catStart = html.indexOf('aria-label="Token categories"');
    const logoIdx = html.indexOf('width="28"', catStart);
    const labelIdx = html.indexOf(">Token<", logoIdx);
    const volIdx = html.indexOf("$4.69B vol", labelIdx);
    expect([catStart, logoIdx, labelIdx, volIdx].every((i) => i > -1)).toBe(true);
    expect(html).not.toContain("18.40%");
    expect(html).not.toContain("12.50%");
    expect(buildNewsSlides([], sampleIntelligence()).length).toBeLessThanOrEqual(NEWS_LIMIT);
    expect(html).not.toContain("Unsafe headline link must be omitted");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("HeroIntelCards helpers", () => {
  it("resolves Solana token paths before falling back and formats relative ages", () => {
    expect([
      resolveIntelTokenHref({ reviewedSymbol: "JUP", solanaMint: "mint1" }, "/markets#movers"),
      resolveIntelTokenHref({ reviewedSymbol: null, solanaMint: "mint1" }, "/markets#movers"),
      resolveIntelTokenHref({ reviewedSymbol: null, solanaMint: null }, "/markets#movers"),
    ]).toEqual(["/t/JUP", "/t/mint1", "/markets#movers"]);

    const now = 1_740_000_000_000;
    expect(
      [now - 30_000, now - 15 * 60_000, now - 3 * 3_600_000, now - 2 * 86_400_000, null].map((t) =>
        formatRelativeAge(t, now),
      ),
    ).toEqual(["just now", "15m ago", "3h ago", "2d ago", ""]);
  });
});

describe("Explore", () => {
  it("renders TokenCard with 24h %, two-people holders icon, MCap, and no liquidity", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    const sol = tokens.find((t) => t.symbol === "SOL");
    expect(sol).toBeDefined();
    if (!sol) return;
    const html = markup(<TokenCard token={sol} />);
    hasAll(html, [
      'viewBox="0 0 26 24"',
      "3.8M",
      "MCap",
      "$88.0B",
      "$184.50",
      'href="/t/SOL"',
      "M6 4h12a1 1 0 0 1 1 1v15.5l-7-4.5-7 4.5V5a1 1 0 0 1 1-1z",
    ]);
    expect(html.indexOf("4.25%")).toBeLessThan(html.indexOf("MCap"));
    expect(html.indexOf("MCap")).toBeLessThan(html.indexOf("3.8M"));
    expect(html).not.toContain("$17.0M");
    expect(html).not.toMatch(/ style\s*=/);
    const edgeHtml = markup(<TokenCard token={sol} edgeToEdge />);
    hasAll(edgeHtml, ["3.8M", "MCap", "$184.50", 'href="/t/SOL"']);
    expect(edgeHtml).not.toEqual(html);
    expect(edgeHtml).not.toMatch(/ style\s*=/);
    expect([
      formatCompactCount(3_800_000),
      formatCompactCount(248_000),
      formatCompactCount(31_600),
      formatCompactCount(834),
      formatCompactCount(null),
    ]).toEqual(["3.8M", "248K", "31.6K", "834", "—"]);
  });

  it("renders the 12-column sortable list view with Buy %, Liquidity, Holders, and links", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    const html = markup(<Explore tokens={tokens} initialView="list" />);
    hasAll(html, [
      ">Token<",
      ">1<",
      ">Price<",
      ">24h%<",
      ">M Cap<",
      ">Vol.<",
      ">Liquidity<",
      ">OI<",
      ">Funding<",
      ">Buy Flow<",
      ">Holders<",
      ">Providers<",
      'aria-label="Sort by Token, first to last"',
      'aria-label="Sort by Price"',
      'aria-label="Sort by M Cap"',
      'aria-label="Sort by Buy Flow"',
      'aria-label="Sort by Liquidity"',
      'aria-label="Sort by Holders"',
      'href="/t/SOL"',
      "$184.50",
      "60%",
      "49%",
      "36%",
      "$17.0M",
      "3.8M",
    ]);
    expect(html).not.toMatch(/>(#|Chart)</);
    expect(html).toContain('aria-label="24-hour trend for Solana"');
    expect(html).not.toMatch(/ style\s*=/);
    const s1 = nextListSort(null, "holders");
    const s2 = nextListSort(s1, "holders");
    expect([s1, s2, nextListSort(s2, "holders")]).toEqual([
      { key: "holders", dir: "desc" },
      { key: "holders", dir: "asc" },
      null,
    ]);
    const byBuy = sortTokensByColumn(tokens, { key: "buyShare", dir: "desc" });
    expect([byBuy[0]?.symbol, byBuy.at(-1)?.buySharePct]).toEqual(["SOL", null]);
  });

  it("filters by category, search, watchlist, sorts missing last, and computes full-row page sizes", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarket().tokens);
    const solMint = tokens.find((t) => t.symbol === "SOL")?.mint ?? "";
    const byCap = filterAndSortTokens(tokens, "all", "", "mcap", new Set());
    expect([byCap[0]?.symbol, byCap[1]?.symbol, byCap.at(-1)?.marketCapUsd]).toEqual([
      "SOL",
      "USDC",
      null,
    ]);
    const bigUsdc = tokens.map((t) => (t.symbol === "USDC" ? { ...t, marketCapUsd: 2e12 } : t));
    expect(filterAndSortTokens(bigUsdc, "all", "", "mcap")[0]?.symbol).toBe("SOL");
    expect(
      filterAndSortTokens(tokens, "stable", "", "name", new Set())
        .map((t) => t.symbol)
        .join(","),
    ).toBe("CASH,EURC,USDG,JupUSD,PYUSD,USDT,USDC,USDS,USD1");
    expect(
      filterAndSortTokens(tokens, "all", "bonk", "mcap", new Set()).map((t) => t.symbol),
    ).toEqual(["BONK", "USELESS"]);
    expect(
      filterAndSortTokens(tokens, "watchlist", "", "mcap", new Set([solMint])).map((t) => t.symbol),
    ).toEqual(["SOL"]);
    expect(filterAndSortTokens(tokens, "all", "", "gainers").map((t) => t.symbol)).toEqual([
      "JUP",
      "SOL",
    ]);
    expect(filterAndSortTokens(tokens, "all", "", "losers").map((t) => t.symbol)).toEqual([
      "BONK",
      "RAY",
    ]);
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => pageSizeForLayout(c, "grid"))).toEqual([
      18, 18, 20, 27, 36, 45, 54,
    ]);
    expect(pageSizeForLayout(6, "list")).toBe(25);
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
