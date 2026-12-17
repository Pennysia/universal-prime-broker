import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { LaunchpadToken } from "../markets/types";
import { RankingPageView } from "./RankingPageView";
import { buildMomentumScatter, buildOrderFlowSummary, buildVolumeShare } from "./ranking-analytics";
import { buildPriceDistribution, selectRankingTokens } from "./ranking-logic";

const SAMPLE_MARKET: readonly TokenMarketData[] = [
  {
    mint: "So11111111111111111111111111111111111111112",
    priceUsd: 185.4,
    change1hPct: 0.5,
    change24hPct: 8.4,
    change7dPct: 12,
    volume24hUsd: 4_500_000_000,
    marketCapUsd: 92_000_000_000,
    buySharePct: 62,
    high24hUsd: 190,
    low24hUsd: 170,
    sparkline7d: [170, 178, 185.4],
    observedAt: 1_797_000_000_000,
  },
  {
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    priceUsd: 1.0,
    change1hPct: 0.0,
    change24hPct: 0.01,
    change7dPct: 0.01,
    volume24hUsd: 8_900_000_000,
    marketCapUsd: 68_000_000_000,
    high24hUsd: 1.001,
    low24hUsd: 0.999,
    sparkline7d: [1, 1, 1],
    observedAt: 1_797_000_000_000,
  },
  {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    priceUsd: 0.000024,
    change1hPct: -1.4,
    change24hPct: -11.2,
    change7dPct: -8,
    volume24hUsd: 620_000_000,
    marketCapUsd: 1_900_000_000,
    buySharePct: 38,
    high24hUsd: 0.000028,
    low24hUsd: 0.000023,
    sparkline7d: [0.000027, 0.000025, 0.000024],
    observedAt: 1_797_000_000_000,
  },
  {
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    priceUsd: 0.94,
    change1hPct: 1.8,
    change24hPct: 14.5,
    change7dPct: 18,
    volume24hUsd: 310_000_000,
    marketCapUsd: 1_300_000_000,
    high24hUsd: 0.98,
    low24hUsd: 0.82,
    sparkline7d: [0.82, 0.88, 0.94],
    observedAt: 1_797_000_000_000,
  },
];

const SAMPLE_NEW: LaunchpadToken = {
  mint: "CpLZeXgWWSt3EqEPtqGGxMKNngK2yfJU1oBdXCUfMtSq",
  symbol: "LAUNCH",
  name: "Launch Token",
  dex: "pumpswap",
  program: "spl-token",
  poolAddress: "Gi1q5ZtNKAfdrix5EJEjVxg8P3kMGZ2UFNJbPwqqn1V1",
  priceUsd: "0.0042",
  liquidityUsd: 180_000,
  volume24hUsd: 650_000,
  fdvUsd: 4_200_000,
  holders: 1_450,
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

describe("RankingPageView and ranking-logic", () => {
  it("ranks tokens within All and specific categories including Stablecoin and builds price distribution", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);
    const byMint = new Map(tokens.map((t) => [t.mint, t]));

    const trendingAll = selectRankingTokens("trending", tokens, [SAMPLE_NEW], byMint, "all", false);
    expect(trendingAll[0]?.symbol).toBe("SOL");
    expect(trendingAll.some((t) => t.category === "stable")).toBe(false);

    const gainersAll = selectRankingTokens("gainers", tokens, [SAMPLE_NEW], byMint, "all", false);
    expect(gainersAll[0]?.symbol).toBe("JUP");
    expect(gainersAll).toHaveLength(10);

    const losersAll = selectRankingTokens("losers", tokens, [SAMPLE_NEW], byMint, "all", false);
    expect(losersAll[0]?.symbol).toBe("BONK");
    expect(losersAll).toHaveLength(10);

    const trendingStables = selectRankingTokens(
      "trending",
      tokens,
      [SAMPLE_NEW],
      byMint,
      "stable",
      false,
    );
    expect(trendingStables.length).toBeGreaterThan(0);
    expect(trendingStables.every((t) => t.category === "stable")).toBe(true);
    expect(trendingStables[0]?.symbol).toBe("USDC");

    const memes = selectRankingTokens("losers", tokens, [SAMPLE_NEW], byMint, "meme", false);
    expect(memes.length).toBeGreaterThan(0);
    expect(memes.every((t) => t.category === "meme")).toBe(true);

    const newly = selectRankingTokens("new", tokens, [SAMPLE_NEW], byMint, "all", false);
    expect(newly[0]?.symbol).toBe("LAUNCH");

    const dist = buildPriceDistribution(tokens);
    expect(dist.buckets).toHaveLength(11);
    expect(dist.upCount).toBe(2);
    expect(dist.downCount).toBe(1);
  });

  it("renders /ranking page with category tabs above all 4 Top-10 cards and price distribution without inline styles", () => {
    const html = markup(
      <ApiProvider>
        <RankingPageView initialMarket={SAMPLE_MARKET} initialNewTokens={[SAMPLE_NEW]} />
      </ApiProvider>,
    );
    for (const expected of [
      "<h1>Rankings</h1>",
      'aria-label="Filter rankings by category"',
      ">All<",
      ">Token<",
      ">Stablecoin<",
      ">Wrapped<",
      ">LST<",
      ">Meme<",
      ">Stock<",
      ">Fund<",
      ">Commodity<",
      'id="trending"',
      'id="gainers"',
      'id="losers"',
      'id="new"',
      ">Trending<",
      ">Top Gainers<",
      ">Top Losers<",
      ">Newly Listed<",
      ">LAUNCH<",
      "5/5",
      "Price Change Distribution",
      "Price up: 2",
      "Price down: 1",
      "Market Pulse",
      ">Momentum<",
      ">Volume<",
      ">Order Flow<",
      "High-vol gainers",
    ]) {
      expect(html).toContain(expected);
    }
    expect(html.indexOf('aria-label="Filter rankings by category"')).toBeLessThan(
      html.indexOf('id="trending"'),
    );
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("builds scatter, volume share, and order flow analytics and matches Explore verified toggle + colHead divider CSS", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);

    const scatter = buildMomentumScatter(tokens, "all");
    expect(scatter.points.map((p) => p.symbol)).toEqual(["SOL", "BONK", "JUP"]);
    expect(scatter.xTicks.length).toBeGreaterThanOrEqual(2);

    const volAll = buildVolumeShare(tokens, "all");
    expect(volAll.mode).toBe("categories");
    expect(volAll.rows[0]?.id).toBe("stable");
    expect(volAll.rows[1]?.id).toBe("token");

    const volToken = buildVolumeShare(
      tokens.filter((t) => t.category === "token"),
      "token",
    );
    expect(volToken.mode).toBe("tokens");
    expect(volToken.rows[0]?.label).toBe("SOL");

    const flow = buildOrderFlowSummary(tokens);
    expect(flow.buyLeaning).toBe(1);
    expect(flow.sellLeaning).toBe(1);
    expect(flow.rows.map((r) => r.symbol)).toEqual(["SOL", "BONK"]);

    const css = readFileSync(join(import.meta.dirname, "RankingPage.module.css"), "utf8");
    expect(css).toContain("border-color: var(--positive);");
    expect(css).toContain("background: var(--positive-soft);");
    expect(css).toContain("background: var(--positive);");
    expect(css).toMatch(/\.colHead\s*\{[^}]*border-bottom:\s*1px solid var\(--border\);/s);
  });
});
