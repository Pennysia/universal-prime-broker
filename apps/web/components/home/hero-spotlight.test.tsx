import type { MetaView } from "@upb/core/contract/meta";
import type { CentiBps, UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { LaunchpadToken } from "../markets/types";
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
      { id: "jupiter", enabled: true, needsKey: false },
      { id: "raydium", enabled: true, needsKey: false },
      { id: "raptor", enabled: true, needsKey: false },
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
      {
        id: "jupiter-exchange-solana",
        symbol: "JUP",
        name: "Jupiter",
        logoUrl: null,
        priceUsd: 0.92,
        change24hPct: 14.5,
        volume24hUsd: 310e6,
        solanaMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        reviewedSymbol: "JUP",
      },
    ],
    losers: [
      {
        id: "zcash",
        symbol: "ZEC",
        name: "Zcash",
        logoUrl: null,
        priceUsd: 52,
        change24hPct: -4.2,
        volume24hUsd: 665e6,
        solanaMint: null,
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
    expect(html).toContain('role="img"');
    expect(html).toContain('stroke-dasharray="2 4"');
    expect(html).toContain("SOL");
    expect(html).toContain("+16.0%");
    expect(html).toContain("ETH");
    expect(html).toContain("+9.0%");
    expect(html).toContain("cbBTC");
    expect(html).toContain("HYPE");
    expect(html).toContain("7d ago");
    expect(html).toContain("Now");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed without fake chart paths when fewer than 2 sparklines are loaded", () => {
    const empty = enrichTokens(REVIEWED_TOKENS);
    const html = markup(<HeroSpotlightChart tokens={empty} />);
    expect(html).toContain("7-day flagship return comparison loads with live market data —");
    expect(html).not.toContain("<path");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("HeroSideRail", () => {
  it("ranks top 5 non-stable tokens by 24h volume and links promos, hot rows, and Explore all", () => {
    const tokens = liveTokens();
    expect(selectHotTokens(tokens).map((t) => t.symbol)).toEqual([
      "ETH",
      "SOL",
      "ZEC",
      "HYPE",
      "cbBTC",
    ]);

    const html = markup(<HeroSideRail tokens={tokens} />);
    expect(html).toContain("Spot &amp; Perps Prime Broker");
    expect(html).toContain("15 spot sources · 199 live perps markets · 0% fee");
    expect(html).toContain('href="/perps"');
    expect(html).toContain("Fill-Quality Audit");
    expect(html).toContain('href="/report"');
    expect(html).toContain(">Trending<");
    expect(html).not.toContain("Hot tokens");
    expect(html).toContain('href="/category/trending"');
    expect(html).toContain("$6.85B vol");
    expect(html).toContain("$3.18B vol");
    expect(html).not.toContain("$3,200");
    expect(html).not.toContain("$184.50");
    expect(html).toContain('href="/t/ETH"');
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain('src="/tokens/So11111111111111111111111111111111111111112.png"');
    expect(html).toContain("Explore all");
    expect(html).toContain('href="/markets"');
    expect(html).not.toMatch(/ style\s*=/);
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
      [5, "3/15"],
    ];

    for (const [idx, needle] of slideExpectations) {
      const html = markup(
        <HeroSpotlight
          tokens={tokens}
          pulse={pulse}
          movers={movers}
          meta={meta}
          intelligence={intelligence}
          initialSlide={idx}
        />,
      );
      expect(html).toContain(needle);
      expect(html).toContain('role="tablist"');
      expect(html).toContain("Explore all");
      expect(html).not.toMatch(/ style\s*=/);
    }

    const slide0 = markup(
      <HeroSpotlight
        tokens={tokens}
        pulse={pulse}
        movers={movers}
        meta={meta}
        intelligence={intelligence}
        initialSlide={0}
      />,
    );
    expect(slide0).toContain('aria-label="Previous: Liquidity &amp; Perps"');
    expect(slide0).toContain('aria-label="Next: Featured token"');
    expect(slide0).toContain("CoinGecko · 1h ago");
    expect(slide0).toContain("CoinDesk · 1d ago");
    expect(slide0).toContain("7D · CoinGecko");
  });

  it("resolves horizontal swipe gestures while ignoring vertical scroll and small taps", () => {
    expect(resolveSwipeDelta(-40, 0)).toBe(1);
    expect(resolveSwipeDelta(-84, 20)).toBe(1);
    expect(resolveSwipeDelta(40, 0)).toBe(-1);
    expect(resolveSwipeDelta(90, -25)).toBe(-1);
    expect(resolveSwipeDelta(-39, 0)).toBe(0);
    expect(resolveSwipeDelta(24, 5)).toBe(0);
    expect(resolveSwipeDelta(-45, 45)).toBe(0);
    expect(resolveSwipeDelta(50, -60)).toBe(0);
    expect(resolveSwipeDelta(0, 120)).toBe(0);
  });
});

describe("TopEditorialStrip", () => {
  it("renders live CoinGecko news with assets.coingecko.com cover, peeking slides, and zero inline styles", () => {
    const tokens = liveTokens();
    const baseIntel = sampleIntel();
    const intelWithCover = {
      ...baseIntel,
      news: baseIntel.news.map((n, idx) => ({
        ...n,
        imageUrl:
          idx === 0
            ? "https://assets.coingecko.com/articles/images/solana-cover.jpg"
            : "https://untrusted.example.com/blocked.jpg",
      })),
    };
    const slides = buildEditorialSlides(tokens, intelWithCover);
    expect(slides).toHaveLength(2);
    expect(slides[0]?.imageUrl).toBe(
      "https://assets.coingecko.com/articles/images/solana-cover.jpg",
    );
    expect(slides[1]?.imageUrl).toBeNull();

    const html = markup(<TopEditorialStrip tokens={tokens} intelligence={intelWithCover} />);
    expect(html).toContain('aria-label="Editorial market spotlight"');
    expect(html).toContain("Solana spot liquidity deepens across 15 competing routers");
    expect(html).toContain("Perps open interest climbs on Solana venues");
    expect(html).toContain("https://assets.coingecko.com/articles/images/solana-cover.jpg");
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain("Read article ↗");
    expect(html).toContain('aria-label="Previous editorial story"');
    expect(html).toContain('aria-label="Next editorial story"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("falls back to real top Solana tokens when news is empty", () => {
    const tokens = liveTokens();
    const html = markup(<TopEditorialStrip tokens={tokens} intelligence={null} />);
    expect(html).toContain("Solana (SOL) live across 15 competing liquidity sources");
    expect(html).toContain("Trade SOL ↗");
    expect(html).toContain('href="/t/SOL"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});

function sampleNewToken(
  mint: string,
  symbol: string,
  name: string,
  priceUsd: string | null,
  liquidityUsd: number | null,
  holders: number | null,
): LaunchpadToken {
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

    const newTokens: readonly LaunchpadToken[] = [
      sampleNewToken(
        "So11111111111111111111111111111111111111112",
        "SOL",
        "Solana",
        "184.5",
        145_000,
        null,
      ),
      sampleNewToken("MintNew2", "NOVA", "Nova Pool", "0.0425", null, 1_240),
      sampleNewToken("MintNew3", "ORBIT", "Orbit", "1.25", 92_000, 480),
      sampleNewToken("MintNew4", "PULSE", "Pulse", "0.008", 41_000, null),
      sampleNewToken("MintNew5", "KITE", "Kite", "0.19", 28_000, 95),
      sampleNewToken("MintNew6", "SIXTH", "Sixth Ignored", "5.00", 10_000, 10),
    ];

    const html = markup(<TopDiscoverStrip tokens={tokens} initialNewTokens={newTokens} />);
    expect(html).toContain('aria-label="Discover markets"');
    expect(html).toContain('href="/category/hot"');
    expect(html).toContain('href="/new-tokens"');
    expect(html).toContain(">Hot<");
    expect(html).toContain(">Top Gainers<");
    expect(html).toContain(">Newly Listed<");
    expect(html).toContain(">ETH<");
    expect(html).toContain(">HYPE<");
    expect(html).toContain(">NOVA<");
    expect(html).toContain(">ORBIT<");
    expect(html).toContain("$380B mcap");
    expect(html).toContain("$88.0B mcap");
    expect(html).toContain("6.10%");
    expect(html).toContain("5.40%");
    expect(html).toContain('viewBox="0 0 26 24"');
    expect(html).toContain("M12 2.6C8.8 6.8");
    expect(html).toContain("120K");
    expect(html).toContain("1.2K");
    expect(html).toContain("$145K");
    expect(html).not.toContain("Nova Pool");
    expect(html).not.toContain("$3,200");
    expect(html).not.toContain("$184.50");
    expect(html).not.toContain("$0.0425");
    expect(html).not.toContain("$1.25");
    expect(html).not.toContain("SIXTH");
    expect(html).not.toContain("Sixth Ignored");
    expect(html).not.toContain("Stocks");
    expect(html).not.toContain("Crypto");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed cleanly before live prices or new-tokens arrive", () => {
    const empty = enrichTokens(REVIEWED_TOKENS);
    expect(selectHotByMarketCapTop5(empty)).toHaveLength(5);
    expect(selectTopGainersTop5(empty)).toHaveLength(5);

    const loadingHtml = markup(<TopDiscoverStrip tokens={empty} />);
    expect(loadingHtml).toContain("Scanning newly created Solana pools…");
    expect(loadingHtml).toContain('href="/new-tokens"');
    expect(loadingHtml).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(<TopDiscoverStrip tokens={empty} initialNewTokens={null} />);
    expect(emptyHtml).toContain("Live launchpad scanner updates as new pools open.");
    expect(emptyHtml).not.toMatch(/ style\s*=/);
  });
});
