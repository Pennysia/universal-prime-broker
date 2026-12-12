import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import CategoryPage, { generateMetadata as categoryMetadata } from "../../app/category/[slug]/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { CategoryView } from "./CategoryView";
import { CATEGORY_PAGES, filterCategoryTokens, resolveCategorySlug } from "./category-slugs";
import { SOL_MINT } from "./portfolio-math";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function marketRow(
  mint: string,
  priceUsd: number,
  change24hPct: number,
  marketCapUsd = 1_000_000_000,
  volume24hUsd = 100_000_000,
): TokenMarketData {
  return {
    mint,
    priceUsd,
    change1hPct: 0,
    change24hPct,
    change7dPct: 0,
    marketCapUsd,
    volume24hUsd,
    high24hUsd: priceUsd,
    low24hUsd: priceUsd,
    sparkline7d: [100, 101],
    observedAt: 1_760_000_000_000,
  };
}

const GAINERS_MARKET: readonly TokenMarketData[] = [
  marketRow(SOL_MINT, 185.5, 4.18, 88_000_000_000, 4_200_000_000),
  marketRow(BONK_MINT, 0.000025, 12.6, 1_900_000_000, 420_000_000),
  marketRow(USDC_MINT, 1.0, 0.05, 60_000_000_000, 7_500_000_000),
  marketRow(JUP_MINT, 0.92, -2.4, 1_250_000_000, 210_000_000),
];

describe("/category/gainers feed", () => {
  it("resolves gainers and top-gainers aliases and places gainers right after hot", () => {
    const gainers = resolveCategorySlug("gainers");
    expect(gainers).toMatchObject({
      slug: "gainers",
      label: "Top Gainers",
      about: "Non-stable Solana tokens ranked by largest 24-hour price gains.",
      kind: "feed",
      defaultSort: "change24h",
    });
    expect(resolveCategorySlug("top-gainers")).toEqual(gainers);
    expect(resolveCategorySlug("TOP-GAINERS")).toEqual(gainers);

    const slugs = CATEGORY_PAGES.map((page) => page.slug);
    expect(slugs.indexOf("gainers")).toBe(slugs.indexOf("hot") + 1);
  });

  it("filters positive non-stable movers sorted descending by 24h change and excludes stables/losers", () => {
    const def = resolveCategorySlug("gainers");
    expect(def).not.toBeNull();
    if (def === null) return;

    const enriched = enrichTokens(REVIEWED_TOKENS, GAINERS_MARKET);
    const filtered = filterCategoryTokens(def, enriched);
    expect(filtered.map((token) => token.symbol)).toEqual(["BONK", "SOL"]);
  });

  it("falls back to all non-stable tokens when no live positive 24h changes exist", () => {
    const def = resolveCategorySlug("gainers");
    expect(def).not.toBeNull();
    if (def === null) return;

    const noMarket = enrichTokens(REVIEWED_TOKENS);
    const fallback = filterCategoryTokens(def, noMarket);
    expect(fallback.length).toBeGreaterThan(0);
    expect(fallback.every((token) => token.category !== "stable")).toBe(true);

    const negativeOnly = enrichTokens(REVIEWED_TOKENS, [
      marketRow(JUP_MINT, 0.92, -2.4),
      marketRow(USDC_MINT, 1.0, 0.02),
    ]);
    const negFallback = filterCategoryTokens(def, negativeOnly);
    expect(negFallback.length).toBe(fallback.length);
    expect(negFallback.every((token) => token.category !== "stable")).toBe(true);
  });

  it("renders /category/gainers page and metadata cleanly with zero inline styles", async () => {
    const meta = await categoryMetadata({ params: Promise.resolve({ slug: "gainers" }) });
    expect(meta.title).toBe("Top Gainers · Pennysia");

    const pageHtml = markup(
      <ApiProvider>
        {await CategoryPage({ params: Promise.resolve({ slug: "gainers" }) })}
      </ApiProvider>,
    );
    expect(pageHtml).toContain("<h1>Top Gainers</h1>");
    expect(pageHtml).not.toMatch(/ style\s*=/);

    const def = resolveCategorySlug("gainers");
    expect(def).not.toBeNull();
    if (def === null) return;

    const liveHtml = markup(
      <ApiProvider>
        <CategoryView category={def} initialMarket={GAINERS_MARKET} />
      </ApiProvider>,
    );
    expect(liveHtml).toContain("<h1>Top Gainers</h1>");
    expect(liveHtml).toContain("2 tokens");
    expect(liveHtml).toContain('href="/t/BONK"');
    expect(liveHtml).toContain('href="/t/SOL"');
    expect(liveHtml).not.toContain('href="/t/USDC"');
    expect(liveHtml).not.toContain('href="/t/JUP"');
    expect(liveHtml).not.toMatch(/ style\s*=/);
  });
});
