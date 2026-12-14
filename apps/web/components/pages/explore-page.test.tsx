import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { ExplorePageView } from "./ExplorePageView";
import {
  buildExploreUrl,
  filterAndOrderExploreTokens,
  parseExploreUrl,
} from "./explore-page-logic";

const SOL = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");
const JUP = REVIEWED_TOKENS.find((t) => t.symbol === "JUP");
const BONK = REVIEWED_TOKENS.find((t) => t.symbol === "BONK");
const USDC = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");

const SAMPLE_MARKET: TokenMarketData[] = [
  ...(SOL
    ? [
        {
          mint: SOL.mint,
          priceUsd: 185,
          change1hPct: 0.5,
          change24hPct: 4.2,
          change7dPct: 10,
          volume24hUsd: 3_000_000_000,
          marketCapUsd: 88_000_000_000,
          high24hUsd: 190,
          low24hUsd: 175,
          sparkline7d: [175, 180, 185],
          observedAt: 1_797_000_000_000,
        },
      ]
    : []),
  ...(JUP
    ? [
        {
          mint: JUP.mint,
          priceUsd: 1.15,
          change1hPct: 2.1,
          change24hPct: 14.8,
          change7dPct: 20,
          volume24hUsd: 250_000_000,
          marketCapUsd: 1_600_000_000,
          high24hUsd: 1.2,
          low24hUsd: 1.0,
          sparkline7d: [1.0, 1.08, 1.15],
          observedAt: 1_797_000_000_000,
        },
      ]
    : []),
  ...(BONK
    ? [
        {
          mint: BONK.mint,
          priceUsd: 0.000025,
          change1hPct: -1.4,
          change24hPct: -18.5,
          change7dPct: -9,
          volume24hUsd: 400_000_000,
          marketCapUsd: 1_900_000_000,
          high24hUsd: 0.00003,
          low24hUsd: 0.000024,
          sparkline7d: [3.0, 2.7, 2.5],
          observedAt: 1_797_000_000_000,
        },
      ]
    : []),
  ...(USDC
    ? [
        {
          mint: USDC.mint,
          priceUsd: 1,
          change1hPct: 0,
          change24hPct: 0.01,
          change7dPct: 0,
          volume24hUsd: 8_000_000_000,
          marketCapUsd: 35_000_000_000,
          high24hUsd: 1.001,
          low24hUsd: 0.999,
          sparkline7d: [1, 1, 1],
          observedAt: 1_797_000_000_000,
        },
      ]
    : []),
];

describe("Explore tokens page (/explore)", () => {
  it("orders tokens by Trending, Hot, Top Gainers, Top Losers, and category filters", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);

    const trending = filterAndOrderExploreTokens(tokens, {
      feed: "trending",
      category: "all",
      query: "",
      sortOverride: null,
    });
    expect(trending[0]?.symbol).toBe("USDC");
    expect(trending[1]?.symbol).toBe("SOL");

    const hot = filterAndOrderExploreTokens(tokens, {
      feed: "hot",
      category: "all",
      query: "",
      sortOverride: null,
    });
    expect(hot[0]?.symbol).toBe("BONK");
    expect(hot[1]?.symbol).toBe("JUP");

    const gainers = filterAndOrderExploreTokens(tokens, {
      feed: "gainers",
      category: "all",
      query: "",
      sortOverride: null,
    });
    expect(gainers[0]?.symbol).toBe("JUP");

    const losers = filterAndOrderExploreTokens(tokens, {
      feed: "losers",
      category: "all",
      query: "",
      sortOverride: null,
    });
    expect(losers[0]?.symbol).toBe("BONK");

    const memes = filterAndOrderExploreTokens(tokens, {
      feed: "all",
      category: "meme",
      query: "",
      sortOverride: null,
    });
    expect(memes.every((t) => t.category === "meme")).toBe(true);
    expect(memes.some((t) => t.symbol === "BONK")).toBe(true);
  });

  it("round-trips shareable /explore?tab=&cat= URLs and renders grid & list views with zero inline styles", () => {
    const parsed = parseExploreUrl("?tab=gainers&cat=meme");
    expect(parsed).toEqual({ feed: "gainers", category: "meme" });
    expect(buildExploreUrl("gainers", "meme")).toBe("/explore?tab=gainers&cat=meme");
    expect(buildExploreUrl("all", "all")).toBe("/explore");

    const gridHtml = markup(
      <ApiProvider>
        <ExplorePageView initialMarket={SAMPLE_MARKET} initialView="grid" />
      </ApiProvider>,
    );
    for (const expected of [
      "Explore tokens",
      ">All<",
      ">Trending<",
      ">Hot<",
      ">Top Gainers<",
      ">Top Losers<",
      ">Newly Listed<",
      "All categories",
      'aria-label="Grid view"',
      'aria-label="List view"',
    ]) {
      expect(gridHtml).toContain(expected);
    }
    expect(gridHtml).not.toMatch(/ style\s*=/);

    const listHtml = markup(
      <ApiProvider>
        <ExplorePageView initialMarket={SAMPLE_MARKET} initialFeed="trending" initialView="list" />
      </ApiProvider>,
    );
    expect(listHtml).toContain("Market cap");
    expect(listHtml).toContain("Volume 24h");
    expect(listHtml).toContain('aria-label="Reset sort to default order"');
    expect(listHtml).toContain('viewBox="0 0 8 12"');
    expect(listHtml).not.toMatch(/ style\s*=/);
  });
});
