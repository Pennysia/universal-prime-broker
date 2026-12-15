import { unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { inferTokenCategory } from "../../lib/market/categories";
import { mergeUniverseEnriched } from "../../lib/market/universe-catalog";
import { markup } from "../../lib/ui/testing";
import { sortTokensByColumn } from "../home/TokenList";
import type { LaunchpadToken } from "../markets/types";
import { ExplorePageView } from "./ExplorePageView";
import { launchpadToEnrichedToken } from "./explore-launchpad";
import {
  buildExploreUrl,
  filterAndOrderExploreTokens,
  parseExploreUrl,
} from "./explore-page-logic";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";

const SAMPLE_LAUNCHPAD: LaunchpadToken = {
  mint: "CpLZeXgWWSt3EqEPtqGGxMKNngK2yfJU1oBdXCUfMtSq",
  symbol: "LAUNCH",
  name: "Launchpad Test",
  poolAddress: "Gi1q5ZtNKAfdrix5EJEjVxg8P3kMGZ2UFNJbPwqqn1V1",
  dex: "pumpswap",
  program: "spl-token",
  priceUsd: "0.00042",
  liquidityUsd: 45_000,
  volume24hUsd: 120_000,
  fdvUsd: 420_000,
  holders: 512,
  top10HoldersPct: 18.4,
  mintAuthority: null,
  freezeAuthority: null,
  extensions: null,
  advisoryStatus: "none",
  createdAt: 1_797_000_000_000,
  observedAt: 1_797_000_180_000,
  fetchedAt: 1_797_000_180_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
  gates: { passed: true, grade: "pass", flags: [], reasons: [] },
};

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

    // SOL stays #1 in default Explore order even when another token has a larger market cap.
    const withBiggerCap = tokens.map((t) =>
      t.symbol === "USDC" ? { ...t, marketCapUsd: 2_000_000_000_000 } : t,
    );
    const defaultOrdered = filterAndOrderExploreTokens(withBiggerCap, {
      feed: "all",
      category: "all",
      query: "",
      sortOverride: null,
    });
    expect(defaultOrdered[0]?.symbol).toBe("SOL");
    expect(defaultOrdered[1]?.symbol).toBe("USDC");
  });

  it("renders 5 Top-5 highlight cards, Top-10 modal, original category capsules, Verified filter, and Price sort with zero inline styles", () => {
    const parsed = parseExploreUrl("?tab=gainers&cat=meme&verified=1");
    expect(parsed).toEqual({
      section: "tokens",
      feed: "gainers",
      category: "meme",
      verifiedOnly: true,
    });
    expect(parseExploreUrl("?tab=rankings").section).toBe("rankings");
    expect(parseExploreUrl("", "#trending").section).toBe("rankings");
    expect(parseExploreUrl("?tab=bundles&cat=stock").section).toBe("bundles");
    expect(parseExploreUrl("?tab=markets").section).toBe("markets");
    expect(parseExploreUrl("?tab=providers").section).toBe("providers");
    expect(parseExploreUrl("?tab=transactions").section).toBe("transactions");
    expect(parseExploreUrl("?cat=stock", "#bundle-mag7").section).toBe("bundles");
    expect(buildExploreUrl("gainers", "meme", true)).toBe(
      "/explore?tab=gainers&cat=meme&verified=1",
    );
    expect(buildExploreUrl("all", "all", false, "rankings")).toBe("/explore?tab=rankings");
    expect(buildExploreUrl("all", "all", false, "bundles")).toBe("/explore?tab=bundles");
    expect(buildExploreUrl("all", "all", false, "markets")).toBe("/explore?tab=markets");
    expect(buildExploreUrl("all", "all", false, "providers")).toBe("/explore?tab=providers");
    expect(buildExploreUrl("all", "all", false, "transactions")).toBe("/explore?tab=transactions");
    expect(buildExploreUrl("all", "all", false)).toBe("/explore");

    const launchpadEnriched = launchpadToEnrichedToken(SAMPLE_LAUNCHPAD, new Map());
    expect(launchpadEnriched.verified).toBe(false);
    const verifiedFiltered = filterAndOrderExploreTokens([launchpadEnriched], {
      feed: "new",
      category: "all",
      query: "",
      sortOverride: null,
      verifiedOnly: true,
    });
    expect(verifiedFiltered).toHaveLength(0);

    const gridHtml = markup(
      <ApiProvider>
        <ExplorePageView
          initialMarket={SAMPLE_MARKET}
          initialNewTokens={[SAMPLE_LAUNCHPAD]}
          initialView="grid"
        />
      </ApiProvider>,
    );
    for (const expected of [
      'aria-label="Top 3 token highlights"',
      'href="/explore?tab=rankings#trending"',
      'href="/explore?tab=rankings#gainers"',
      'href="/explore?tab=rankings#losers"',
      'href="/explore?tab=rankings#new"',
      'aria-label="View Trending rankings"',
      'aria-label="View Top Gainers rankings"',
      'aria-label="View Top Losers rankings"',
      'aria-label="View Newly Listed rankings"',
      ">Trending<",
      ">Top Gainers<",
      ">Top Losers<",
      ">Newly Listed<",
      ">More ›<",
      "LAUNCH",
      'aria-label="Explore sections"',
      ">Explore tokens<",
      ">Rankings<",
      ">Bundles<",
      ">Market Data<",
      ">Providers<",
      ">Transactions<",
      'aria-label="Filter tokens by category"',
      ">All<",
      ">Stablecoin<",
      ">Meme<",
      "Verified only",
      'aria-label="Grid view"',
      'aria-label="List view"',
    ]) {
      expect(gridHtml).toContain(expected);
    }
    expect(gridHtml.indexOf(">Explore tokens<")).toBeLessThan(gridHtml.indexOf(">Rankings<"));
    expect(gridHtml.indexOf(">Rankings<")).toBeLessThan(gridHtml.indexOf(">Bundles<"));
    expect(gridHtml.indexOf(">Bundles<")).toBeLessThan(gridHtml.indexOf(">Market Data<"));
    expect(gridHtml.indexOf(">Market Data<")).toBeLessThan(gridHtml.indexOf(">Providers<"));
    const dividerMatches = gridHtml.match(/sectionDivider/g) ?? [];
    expect(dividerMatches).toHaveLength(2);
    const firstDivider = gridHtml.indexOf("sectionDivider");
    const secondDivider = gridHtml.indexOf("sectionDivider", firstDivider + 1);
    expect(gridHtml.indexOf(">Bundles<")).toBeLessThan(firstDivider);
    expect(firstDivider).toBeLessThan(gridHtml.indexOf(">Market Data<"));
    expect(gridHtml.indexOf(">Market Data<")).toBeLessThan(secondDivider);
    expect(secondDivider).toBeLessThan(gridHtml.indexOf(">Providers<"));
    expect(gridHtml).not.toMatch(/\d+\s+tokens<\/span>/);
    expect(gridHtml).not.toContain(">Top 10 ›<");
    expect(gridHtml).not.toContain('aria-label="Switch gainers or losers"');
    // Explore sections tablist -> category capsules -> category status figures -> token grid.
    expect(gridHtml.indexOf('aria-label="Top 3 token highlights"')).toBeLessThan(
      gridHtml.indexOf('aria-label="Explore sections"'),
    );
    expect(gridHtml.indexOf('aria-label="Explore sections"')).toBeLessThan(
      gridHtml.indexOf('aria-label="Filter tokens by category"'),
    );
    expect(gridHtml.indexOf('aria-label="Filter tokens by category"')).toBeLessThan(
      gridHtml.indexOf('aria-label="Category figures"'),
    );
    expect(gridHtml).toContain("Combined market cap");
    expect(gridHtml).toContain('aria-label="About Combined market cap"');
    expect(gridHtml).toContain('id="cat-stat-tip-mcap" role="tooltip"');
    expect(gridHtml).toContain("Solana market cap");
    expect(gridHtml).toContain('aria-label="About Solana market cap"');
    expect(gridHtml).toContain('id="cat-stat-tip-solcap" role="tooltip"');
    expect(gridHtml).toContain('aria-label="About 24h volume"');
    expect(gridHtml).toContain('aria-label="About Listed tokens"');
    expect(gridHtml).not.toMatch(/ style\s*=/);

    const listHtml = markup(
      <ApiProvider>
        <ExplorePageView initialMarket={SAMPLE_MARKET} initialView="list" />
      </ApiProvider>,
    );
    expect(listHtml).toContain('aria-label="Sort by Token, first to last"');
    expect(listHtml).toContain('aria-label="Sort by Price"');
    expect(listHtml).toContain(">M Cap<");
    expect(listHtml).toContain(">Vol.<");
    expect(listHtml).toContain(">Liquidity<");
    expect(listHtml).toContain(">OI<");
    expect(listHtml).not.toContain(">#<");
    expect(listHtml).toContain('viewBox="0 0 8 12"');
    expect(listHtml).not.toMatch(/ style\s*=/);

    const sampleTokens = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);
    const byPriceDesc = sortTokensByColumn(sampleTokens, { key: "price", dir: "desc" });
    const byPriceAsc = sortTokensByColumn(sampleTokens, { key: "price", dir: "asc" });
    expect([byPriceDesc[0]?.symbol, byPriceAsc[0]?.symbol, byPriceAsc.at(-1)?.priceUsd]).toEqual([
      "SOL",
      "BONK",
      null,
    ]);

    const drawerHtml = markup(
      <LaunchpadResearchDrawer token={SAMPLE_LAUNCHPAD} onClose={() => undefined} />,
    );
    expect(drawerHtml).toContain("Fail-closed safety screening");
    expect(drawerHtml).toContain("Open token &amp; trade →");
    expect(drawerHtml).not.toMatch(/ style\s*=/);

    const rankingsHtml = markup(
      <ApiProvider>
        <ExplorePageView
          initialSection="rankings"
          initialMarket={SAMPLE_MARKET}
          initialNewTokens={[SAMPLE_LAUNCHPAD]}
        />
      </ApiProvider>,
    );
    expect(rankingsHtml).toContain('aria-label="Filter rankings by category"');
    expect(rankingsHtml).toContain('id="trending"');
    expect(rankingsHtml).toContain('id="gainers"');
    expect(rankingsHtml).toContain("Price Change Distribution");
    expect(rankingsHtml).not.toMatch(/ style\s*=/);

    const bundlesHtml = markup(
      <ApiProvider>
        <ExplorePageView initialSection="bundles" initialMarket={SAMPLE_MARKET} />
      </ApiProvider>,
    );
    expect(bundlesHtml).toContain('aria-label="Filter bundles"');
    expect(bundlesHtml).toContain('aria-label="Token layout"');
    expect(bundlesHtml).toContain("Verified only");
    expect(bundlesHtml).toContain('aria-label="Token bundles"');
    expect(bundlesHtml).toContain('id="bundle-mag7"');
    expect(bundlesHtml).toContain("Mag 7 bundle");
    expect(bundlesHtml).toContain('id="bundle-token"');
    expect(bundlesHtml).not.toContain('aria-label="Filter tokens by category"');
    expect(bundlesHtml).not.toMatch(/ style\s*=/);

    const providersHtml = markup(
      <ApiProvider>
        <ExplorePageView initialSection="providers" initialMarket={SAMPLE_MARKET} />
      </ApiProvider>,
    );
    expect(providersHtml).toContain('aria-label="Filter providers by category"');
    expect(providersHtml).toContain('aria-label="Live system status"');
    expect(providersHtml).toContain(">Track record<");
    expect(providersHtml).not.toContain(">All venues<");
    expect(providersHtml).not.toMatch(/ style\s*=/);

    const txHtml = markup(
      <ApiProvider>
        <ExplorePageView
          initialSection="transactions"
          initialMarket={SAMPLE_MARKET}
          initialSwaps={[
            {
              txHash: "5".repeat(88),
              blockTime: unixMs(1_700_000_000_000),
              side: "buy",
              volumeUsd: 12_500,
              priceUsd: 145.2,
              fromAmount: "12500",
              toAmount: "86.08",
              poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
              symbol: "SOL",
              tokenName: "Solana",
              mint: "So11111111111111111111111111111111111111112",
              logoUrl: null,
            },
          ]}
        />
      </ApiProvider>,
    );
    expect(txHtml).toContain('aria-label="Live Solana transactions"');
    expect(txHtml).toContain(">Buy<");
    expect(txHtml).toContain("$12,500.00");
    expect(txHtml).toContain("solscan.io/tx/");
    expect(txHtml).not.toMatch(/ style\s*=/);
  });

  it("merges CoinGecko Solana ecosystem tokens into Explore with category inference and Verified filtering", () => {
    const reviewed = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);
    const popcatMint = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    const vsolMint = "vSoLxydx6akxyMD9XEcPvGYNGq6Nn66oqVb3UkGkei7";
    const merged = mergeUniverseEnriched(reviewed, [
      {
        mint: popcatMint,
        symbol: "POPCAT",
        name: "Popcat",
        logoUrl: "https://coin-images.coingecko.com/coins/images/33760/large/popcat.png",
        priceUsd: 0.42,
        change24hPct: 12.5,
        marketCapUsd: 410_000_000,
        volume24hUsd: 85_000_000,
        tier: "ecosystem",
        verified: true,
        hasPerp: false,
        perpVenues: [],
        maxPerpLeverage: null,
        marketCapRank: 112,
      },
      {
        mint: vsolMint,
        symbol: "VSOL",
        name: "The Vault Staked SOL",
        logoUrl: null,
        priceUsd: 210,
        change24hPct: 4.1,
        marketCapUsd: 120_000_000,
        volume24hUsd: 5_000_000,
        tier: "ecosystem",
        verified: false,
        hasPerp: false,
        perpVenues: [],
        maxPerpLeverage: null,
        marketCapRank: 240,
      },
    ]);
    expect(merged.length).toBe(reviewed.length + 2);
    expect(inferTokenCategory("POPCAT", "Popcat")).toBe("meme");
    expect(inferTokenCategory("VSOL", "The Vault Staked SOL")).toBe("lst");
    expect(inferTokenCategory("PAXG", "PAX Gold")).toBe("commodity");
    expect(inferTokenCategory("XAUT0", "Tether Gold Tokens")).toBe("commodity");
    expect(inferTokenCategory("XAUM", "Matrixdock Gold")).toBe("commodity");
    expect(inferTokenCategory("SLVON", "iShares Silver Trust (Ondo Tokenized Stock)")).toBe(
      "commodity",
    );
    expect(inferTokenCategory("BUIDL", "BlackRock USD Institutional Digital Liquidity Fund")).toBe(
      "fund",
    );
    expect(inferTokenCategory("SPYON", "SPDR S&P 500 ETF (Ondo Tokenized ETF)")).toBe("fund");
    expect(inferTokenCategory("USTB", "Invesco Short Duration US Government Securities Fund")).toBe(
      "fund",
    );
    expect(inferTokenCategory("JLP", "Jupiter Perps LP")).toBe("token");
    const popcat = merged.find((t) => t.mint === popcatMint);
    const vsol = merged.find((t) => t.mint === vsolMint);
    expect(popcat?.verified).toBe(true);
    expect(popcat?.category).toBe("meme");
    expect(vsol?.verified).toBe(false);

    const verifiedOnly = filterAndOrderExploreTokens(merged, {
      feed: "all",
      category: "all",
      query: "",
      sortOverride: "mcap",
      verifiedOnly: true,
    });
    expect(verifiedOnly.some((t) => t.mint === popcatMint)).toBe(true);
    expect(verifiedOnly.some((t) => t.mint === vsolMint)).toBe(false);
    expect(verifiedOnly.length).toBe(reviewed.length + 1);
  });
});
