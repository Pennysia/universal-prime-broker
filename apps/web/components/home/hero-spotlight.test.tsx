import type { MetaView } from "@upb/core/contract/meta";
import type { CentiBps, UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { MarketHealthWire } from "../markets/health-types";
import type { LaunchpadToken } from "../markets/types";
import { HeroHealthCard } from "./HeroHealthCard";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { HeroSideRail, selectHotTokens } from "./HeroSideRail";
import { HERO_SLIDE_LABELS, HeroSpotlight, resolveSwipeDelta } from "./HeroSpotlight";
import { buildSpotlightSeries, HeroSpotlightChart } from "./HeroSpotlightChart";
import {
  selectHotByMarketCapTop5,
  selectTopGainersTop5,
  TopDiscoverStrip,
} from "./TopDiscoverStrip";
import { buildEditorialSlides, TopEditorialStrip } from "./TopEditorialStrip";

const UP_SERIES = [100, 102, 104, 103, 107, 109];
const STRONG_UP = [50, 52, 54, 55, 57, 58];
const MIXED_SERIES = [200, 198, 202, 205, 206, 208];
const DOWN_SERIES = [10, 9.8, 9.6, 9.5, 9.4, 9.2];

function hasAll(html: string, expected: readonly string[]) {
  for (const s of expected) expect(html).toContain(s);
}

function hasNone(html: string, forbidden: readonly string[]) {
  for (const s of forbidden) expect(html).not.toContain(s);
}

function liveTokens() {
  const bySym = new Map(REVIEWED_TOKENS.map((t) => [t.symbol, t]));
  const observedAt = 1_740_000_000_000 as UnixMs;
  const rows = [
    ["ETH", 3200, 3.2, 5.2, 380e9, 6.85e9, UP_SERIES],
    ["SOL", 184.5, 4.25, 9.0, 88e9, 3.18e9, STRONG_UP],
    ["cbBTC", 95_000, 2.4, 4.0, 18e9, 290e6, MIXED_SERIES],
    ["HYPE", 24.1, 6.1, 16.0, 8e9, 589e6, STRONG_UP],
    ["ZEC", 52.0, -1.5, -8.0, 850e6, 665e6, DOWN_SERIES],
    ["JUP", 0.92, 5.4, 12.2, 2.6e9, 210e6, UP_SERIES],
    ["USDC", 1.0, 0.01, 0.0, 42e9, 9.2e9, UP_SERIES],
  ] as const;

  return enrichTokens(
    REVIEWED_TOKENS,
    rows.flatMap(
      ([sym, priceUsd, change24hPct, change7dPct, marketCapUsd, volume24hUsd, spark]) => {
        const tok = bySym.get(sym);
        return tok
          ? [
              {
                mint: tok.mint,
                priceUsd,
                change1hPct: 0.2,
                change24hPct,
                change7dPct,
                marketCapUsd,
                volume24hUsd,
                high24hUsd: priceUsd * 1.03,
                low24hUsd: priceUsd * 0.97,
                holders: 120_000,
                liquidityUsd: 8_000_000,
                buySharePct: 54,
                sparkline7d: [...spark],
                observedAt,
              },
            ]
          : [];
      },
    ),
  );
}

function sampleMeta(): MetaView {
  return {
    plan: {
      plan: "keyless",
      state: "resolved",
      precision: "minute",
      label: "Keyless",
      resolvedAt: 1_740_000_000_000 as UnixMs,
    },
    capabilities: { orders: true, sender: false, secondCandles: false },
    providers: [
      ...(["jupiter", "raydium", "raptor"] as const).map((id) => ({
        id,
        enabled: true,
        needsKey: false,
      })),
      { id: "titan", enabled: false, needsKey: true },
    ],
    attribution: [],
    rent: { "spl-token": null, "token-2022": null },
    assumptions: {
      bandFloorCentiBps: { candles: 100n as CentiBps, priorTrade: 100n as CentiBps },
      indexLagMs: 120_000,
    },
  };
}

function sampleIntel(): HeroIntelligenceData {
  const observedAt = 1_740_000_000_000;
  const coin = (
    id: string,
    symbol: string,
    name: string,
    priceUsd: number,
    change24hPct: number,
    volume24hUsd: number,
    solanaMint: string | null,
    reviewedSymbol: string | null,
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
    solSentiment: { upPct: 81.2, downPct: 18.8 },
    gainers: [
      coin(
        "jupiter-exchange-solana",
        "JUP",
        "Jupiter",
        0.92,
        14.5,
        310e6,
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        "JUP",
      ),
    ],
    losers: [coin("zcash", "ZEC", "Zcash", 52, -4.2, 665e6, null, null)],
    trending: {
      coins: [
        coin(
          "solana",
          "SOL",
          "Solana",
          184.5,
          4.25,
          3.2e9,
          "So11111111111111111111111111111111111111112",
          "SOL",
        ),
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
        buys24h: 700,
        sells24h: 300,
        baseTokenMint: "So11111111111111111111111111111111111111112",
      },
    ],
    news: [
      {
        title: "Solana spot liquidity deepens across 15 competing routers",
        url: "https://www.coingecko.com/en/news/solana-liquidity",
        sourceName: "CoinGecko",
        author: null,
        postedAt: observedAt - 3_600_000,
        relatedCoinIds: ["solana"],
      },
      {
        title: "Perps open interest climbs on Solana venues",
        url: "https://www.coingecko.com/en/news/solana-perps",
        sourceName: "CoinDesk",
        author: null,
        postedAt: observedAt - 86_400_000,
        relatedCoinIds: ["solana"],
      },
    ],
    observedAt,
    source: "coingecko",
  };
}

describe("HeroSpotlightChart", () => {
  it("normalizes up to 4 flagship series to % return and renders pure SVG with zero inline styles", () => {
    const tokens = liveTokens();
    const series = buildSpotlightSeries(tokens);
    expect(series.map((s) => s.symbol)).toEqual(["SOL", "ETH", "cbBTC", "HYPE"]);
    expect(series[0]?.points[0]).toBe(0);
    expect(series[0]?.lastPct).toBeCloseTo(16, 1);

    const html = markup(<HeroSpotlightChart tokens={tokens} />);
    hasAll(html, [
      'role="img"',
      'stroke-dasharray="2 4"',
      "SOL",
      "+16.0%",
      "ETH",
      "+9.0%",
      "cbBTC",
      "HYPE",
      "7d ago",
      "Now",
    ]);
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed without fake chart paths when fewer than 2 sparklines are loaded", () => {
    const html = markup(<HeroSpotlightChart tokens={enrichTokens(REVIEWED_TOKENS)} />);
    expect(html).toContain("7-day flagship return comparison loads with live market data —");
    expect(html).not.toContain("<path");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("HeroSideRail", () => {
  it("renders Trending, Top Gainers, Top Losers, Newly Listed (top 3 each) and wide Market health treemap", () => {
    const tokens = liveTokens();
    expect(selectHotTokens(tokens).map((t) => t.symbol)).toEqual(["ETH", "SOL", "ZEC"]);

    const html = markup(
      <HeroSideRail tokens={tokens} initialNewTokens={SAMPLE_NEW_TOKENS.slice(0, 5)} />,
    );
    expect((html.match(/<ol\b/g) ?? []).length).toBe(4);
    expect([...html.matchAll(/railRank[^>]*>([1-5])<\/span>/g)].map((m) => m[1]).join("")).toBe(
      "123123123123",
    );
    const titles = [">Trending<", ">Top Gainers<", ">Top Losers<", ">Newly Listed<"];
    expect(titles.map((s) => html.indexOf(s))).toEqual(
      titles.map((s) => html.indexOf(s)).sort((a, b) => a - b),
    );
    hasAll(html, [
      ...["trending", "gainers", "losers", "new"].map((k) => `href="/explore?tab=rankings#${k}"`),
      ...titles,
      ">More ›<",
      "$6.85B vol",
      "$3.18B vol",
      "6.10%",
      ">NOVA<",
      "1.2K",
      "$145K",
      'href="/t/ETH"',
      'href="/t/SOL"',
      'src="/tokens/So11111111111111111111111111111111111111112.png"',
    ]);
    hasNone(html, [
      "<ul",
      "Explore all",
      ">Hot<",
      "Market health",
      "Spot &amp; Perps Prime Broker",
      "Fill-Quality Audit",
      "Hot tokens",
      "$3,200",
      "$184.50",
    ]);
    expect(html).not.toMatch(/ style\s*=/);

    const groupTokens = (
      [
        ["BTC", 1.8e12, 2.4],
        ["SOL", 88e9, 4.2],
        ["FIGR_HELOC", 1e9, 0.1],
      ] as const
    ).map(([s, m, c]) => ({ id: s, symbol: s, name: s, change24hPct: c, marketCapUsd: m }));
    const sampleHealth = {
      breadth: { upCount: 118, downCount: 48, flatCount: 12 },
      mapGroups: [{ id: "layer-1", name: "Layer 1", marketCapUsd: 2e12, tokens: groupTokens }],
    } as unknown as MarketHealthWire;
    const liveHtml = markup(<HeroHealthCard initialHealth={sampleHealth} />);
    hasAll(liveHtml, [
      "Market health",
      'href="/explore?tab=markets"',
      "M3 12h4l3-7 4 14 3-7h4",
      "Layer 1",
      "BTC",
      "SOL",
      "FIGR_HELOC",
      "$1.80T",
      "$88.0B",
      'aria-label="Market heatmap segments"',
      'viewBox="0 0 920 290"',
    ]);
    hasNone(liveHtml, ["118 up", "48 down"]);
    expect(liveHtml).not.toMatch(/ style\s*=/);
  });
});

describe("HeroSpotlight", () => {
  it("renders all 6 switchable slides with bottom nav bar and zero inline styles", () => {
    const tokens = liveTokens();
    const pulse = marketPulse(tokens);
    const movers = biggestMovers(tokens);
    const meta = sampleMeta();
    const intelligence = sampleIntel();

    expect(HERO_SLIDE_LABELS).toHaveLength(6);

    const slideExpectations: readonly (readonly [number, string])[] = [
      [0, "SOL 81% bullish"],
      [1, "Trade ETH →"],
      [2, "Biggest moves"],
      [3, "Trending &amp; Solana pools"],
      [4, "All news &amp; markets →"],
      [5, "3/43"],
    ];

    const renderSlide = (idx: number) =>
      markup(
        <HeroSpotlight
          tokens={tokens}
          pulse={pulse}
          movers={movers}
          meta={meta}
          intelligence={intelligence}
          initialSlide={idx}
        />,
      );
    for (const [idx, needle] of slideExpectations) {
      const html = renderSlide(idx);
      hasAll(html, [
        needle,
        'role="tablist"',
        "Market health",
        ">Trending<",
        "Top Gainers",
        "Newly Listed",
      ]);
      expect(html).not.toContain("Explore all");
      expect(html).not.toMatch(/ style\s*=/);
    }
    hasAll(renderSlide(0), [
      'aria-label="Previous: Liquidity &amp; Perps"',
      'aria-label="Next: Featured token"',
      'aria-label="Show previous slide: Liquidity &amp; Perps"',
      'aria-label="Show next slide: Featured token"',
      "inert",
      "CoinGecko · 1h ago",
      "CoinDesk · 1d ago",
      "7D · CoinGecko",
    ]);
  });

  it("resolves horizontal swipe gestures while ignoring vertical scroll and small taps", () => {
    const cases: readonly (readonly [number, number, number])[] = [
      [-40, 0, 1],
      [-84, 20, 1],
      [40, 0, -1],
      [90, -25, -1],
      [-39, 0, 0],
      [24, 5, 0],
      [-45, 45, 0],
      [50, -60, 0],
      [0, 120, 0],
    ];
    for (const [dx, dy, expected] of cases) expect(resolveSwipeDelta(dx, dy)).toBe(expected);
  });
});

describe("TopEditorialStrip", () => {
  it("renders live CoinGecko news with assets.coingecko.com cover, peeking slides, and zero inline styles", () => {
    const tokens = liveTokens();
    const baseIntel = sampleIntel();
    const cover = "https://assets.coingecko.com/articles/images/solana-cover.jpg";
    const intelWithCover = {
      ...baseIntel,
      news: baseIntel.news.map((n, i) => ({
        ...n,
        imageUrl: i === 0 ? cover : "https://untrusted.example.com/blocked.jpg",
      })),
    };
    const slides = buildEditorialSlides(tokens, intelWithCover);
    expect([slides.length, slides[0]?.imageUrl, slides[1]?.imageUrl]).toEqual([2, cover, null]);
    const html = markup(<TopEditorialStrip tokens={tokens} intelligence={intelWithCover} />);
    hasAll(html, [
      'aria-label="Editorial market spotlight"',
      "Solana spot liquidity deepens across 15 competing routers",
      cover,
      'referrerPolicy="no-referrer"',
      "Read article ↗",
    ]);
    expect(html).not.toMatch(/ style\s*=/);
    const fallback = markup(<TopEditorialStrip tokens={tokens} intelligence={null} />);
    hasAll(fallback, ["Solana (SOL) live across 15 competing liquidity sources", 'href="/t/SOL"']);
    expect(fallback).not.toMatch(/ style\s*=/);
  });
});

function sampleNewToken([mint, symbol, name, priceUsd, liquidityUsd, holders]: readonly [
  string,
  string,
  string,
  string | null,
  number | null,
  number | null,
]): LaunchpadToken {
  return {
    mint,
    symbol,
    name,
    poolAddress: `pool-${symbol}`,
    dex: "raydium",
    program: "spl-token",
    priceUsd,
    liquidityUsd,
    volume24hUsd: 50_000,
    fdvUsd: 1_000_000,
    holders,
    top10HoldersPct: 18,
    mintAuthority: null,
    freezeAuthority: null,
    extensions: null,
    advisoryStatus: "none",
    createdAt: 1_739_999_940_000,
    observedAt: 1_740_000_000_000,
    fetchedAt: 1_740_000_000_000,
    source: { id: "geckoterminal", endpoint: "/networks/solana/new_pools" },
    gates: { passed: true, grade: "pass", flags: [], reasons: [] },
  };
}

const SAMPLE_NEW_TOKENS: readonly LaunchpadToken[] = (
  [
    ["So11111111111111111111111111111111111111112", "SOL", "Solana", "184.5", 145_000, null],
    ["MintNew2", "NOVA", "Nova Pool", "0.0425", null, 1_240],
    ["MintNew3", "ORBIT", "Orbit", "1.25", 92_000, 480],
    ["MintNew4", "PULSE", "Pulse", "0.008", 41_000, null],
    ["MintNew5", "KITE", "Kite", "0.19", 28_000, 95],
    ["MintNew6", "SIXTH", "Sixth Ignored", "5.00", 10_000, 10],
  ] as const
).map(sampleNewToken);

describe("TopDiscoverStrip", () => {
  it("renders Hot (MCap only), Top Gainers (% only), and Newly Listed (Holders + Liquidity, no prices)", () => {
    const tokens = liveTokens().map((t) =>
      t.symbol === "ZEC" ? { ...t, change24hPct: -18.5 } : t,
    );
    expect(selectHotByMarketCapTop5(tokens).map((t) => t.symbol)).toEqual([
      "ETH",
      "SOL",
      "USDC",
      "cbBTC",
      "HYPE",
    ]);
    expect(selectTopGainersTop5(tokens).map((t) => t.symbol)).toEqual([
      "HYPE",
      "JUP",
      "SOL",
      "ETH",
      "cbBTC",
    ]);
    const html = markup(<TopDiscoverStrip tokens={tokens} initialNewTokens={SAMPLE_NEW_TOKENS} />);
    hasAll(html, [
      'aria-label="Discover markets"',
      'href="/explore?tab=rankings#trending"',
      'href="/explore?tab=rankings#gainers"',
      'href="/new-tokens"',
      ">Hot<",
      ">Top Gainers<",
      ">Newly Listed<",
      ">ETH<",
      ">HYPE<",
      ">NOVA<",
      "$380B mcap",
      "6.10%",
      'viewBox="0 0 26 24"',
      "M12 2.6C8.8 6.8",
      "120K",
      "1.2K",
      "$145K",
    ]);
    hasNone(html, ["Nova Pool", "$3,200", "$184.50", "$0.0425", "SIXTH", "Stocks", "Crypto"]);
    expect(html).not.toMatch(/ style\s*=/);
    const empty = enrichTokens(REVIEWED_TOKENS);
    expect([selectHotByMarketCapTop5(empty).length, selectTopGainersTop5(empty).length]).toEqual([
      5, 5,
    ]);
    hasAll(markup(<TopDiscoverStrip tokens={empty} />), ["Scanning newly created Solana pools…"]);
    expect(markup(<TopDiscoverStrip tokens={empty} initialNewTokens={null} />)).toContain(
      "Live launchpad scanner updates as new pools open.",
    );
  });
});
