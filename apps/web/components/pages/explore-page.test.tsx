import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { sortTokensByColumn } from "../home/TokenList";
import type { LaunchpadToken } from "../markets/types";
import { ExplorePageView } from "./ExplorePageView";
import { launchpadToEnrichedToken } from "./explore-launchpad";
import {
  buildExploreUrl,
  filterAndOrderExploreTokens,
  parseExploreUrl,
  parseExploreWorkspace,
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
  });

  it("renders 5 Top-5 highlight cards, Top-10 modal, original category capsules, Verified filter, and Price sort with zero inline styles", () => {
    const parsed = parseExploreUrl("?tab=gainers&cat=meme&verified=1");
    expect(parsed).toEqual({ feed: "gainers", category: "meme", verifiedOnly: true });
    expect(buildExploreUrl("gainers", "meme", true)).toBe(
      "/explore?tab=gainers&cat=meme&verified=1",
    );
    expect(buildExploreUrl("all", "all", false)).toBe("/explore");
    expect(buildExploreUrl("all", "all", false, "screener")).toBe("/explore?view=screener");
    expect(parseExploreWorkspace("screener")).toBe("screener");
    expect(parseExploreWorkspace("pools")).toBe("screener");
    expect(parseExploreWorkspace("universe")).toBe("screener");
    expect(parseExploreWorkspace("log")).toBe("screener");
    expect(parseExploreWorkspace("unknown")).toBe("tokens");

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
      'aria-label="Explore view"',
      ">Tokens<",
      ">Screener<",
      'aria-label="Top 3 token highlights"',
      'aria-label="Expand Trending top 10"',
      'aria-label="Expand Top Gainers top 10"',
      'aria-label="Expand Top Losers top 10"',
      'aria-label="Expand Newly Listed top 10"',
      ">Trending<",
      ">Top Gainers<",
      ">Top Losers<",
      ">Newly Listed<",
      "LAUNCH",
      "<h1>Explore tokens</h1>",
      "tokens</span>",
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
    expect(gridHtml).not.toContain('aria-label="Expand Hot top 10"');
    expect(gridHtml).not.toContain('aria-label="Switch gainers or losers"');
    // Explore tokens heading sits underneath the 4 highlight cards and above the category capsules.
    expect(gridHtml.indexOf('aria-label="Top 3 token highlights"')).toBeLessThan(
      gridHtml.indexOf("<h1>Explore tokens</h1>"),
    );
    expect(gridHtml.indexOf("<h1>Explore tokens</h1>")).toBeLessThan(
      gridHtml.indexOf('aria-label="Filter tokens by category"'),
    );
    expect(gridHtml).not.toMatch(/ style\s*=/);

    const listHtml = markup(
      <ApiProvider>
        <ExplorePageView initialMarket={SAMPLE_MARKET} initialView="list" />
      </ApiProvider>,
    );
    expect(listHtml).toContain('aria-label="Sort by Score"');
    expect(listHtml).toContain('aria-label="Sort by Age"');
    expect(listHtml).toContain("Score (0–100)");
    expect(listHtml).toContain('aria-label="Sort by Price"');
    expect(listHtml).toContain("Market cap");
    expect(listHtml).toContain("Volume 24h");
    expect(listHtml).toContain('aria-label="Reset sort to default order"');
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

    const modalHtml = markup(
      <ApiProvider>
        <ExplorePageView
          initialFeed="new"
          initialMarket={SAMPLE_MARKET}
          initialNewTokens={[SAMPLE_LAUNCHPAD]}
        />
      </ApiProvider>,
    );
    expect(modalHtml).toContain('aria-label="Newly Listed Top 10"');
    expect(modalHtml).toContain("Research (5/5)");
    expect(modalHtml).toContain(`href="/t/${SAMPLE_LAUNCHPAD.mint}"`);
    expect(modalHtml).not.toMatch(/ style\s*=/);

    const drawerHtml = markup(
      <LaunchpadResearchDrawer token={SAMPLE_LAUNCHPAD} onClose={() => undefined} />,
    );
    expect(drawerHtml).toContain("Fail-closed safety screening");
    expect(drawerHtml).toContain("Open token &amp; trade →");
    expect(drawerHtml).not.toMatch(/ style\s*=/);

    const screenerHtml = markup(
      <ApiProvider>
        <ExplorePageView initialWorkspace="screener" initialPools={[]} />
      </ApiProvider>,
    );
    expect(screenerHtml).toContain('aria-label="Top 3 token highlights"');
    expect(screenerHtml).toContain("<h1>Explore tokens</h1>");
    expect(screenerHtml).toContain("Quality Momentum");
    expect(screenerHtml).toContain(">Pools<");
    expect(screenerHtml).toContain(">Tokens (200+)<");
    expect(screenerHtml).not.toContain("<h1>Screener</h1>");
    expect(screenerHtml).not.toMatch(/ style\s*=/);
  });
});
