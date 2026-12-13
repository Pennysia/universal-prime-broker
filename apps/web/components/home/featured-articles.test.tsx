import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import {
  ARTICLES_LIMIT,
  buildFeaturedArticles,
  COINGECKO_LEARN_URL,
  FeaturedArticlesPanel,
} from "./FeaturedArticlesPanel";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { StorefrontView } from "./Storefront";

const SAMPLE_NOW = Date.parse("2026-12-13T16:00:00Z");

const SAMPLE_INTEL: HeroIntelligenceData = {
  global: null,
  solSentiment: null,
  gainers: [],
  losers: [],
  trending: null,
  trendingPools: [],
  news: [
    {
      title: "Solana daily volume climbs past $4B",
      url: "https://www.coindesk.com/solana-volume",
      imageUrl: "https://coin-images.coingecko.com/articles/images/1/large/sol.jpg",
      sourceName: "CoinDesk",
      author: null,
      postedAt: SAMPLE_NOW - 3_600_000,
      relatedCoinIds: ["solana"],
    },
  ],
  articles: [
    {
      title: "What Are Crypto Narratives? Top 10 Narratives for 2026 (UPDATED)",
      url: "https://www.coingecko.com/learn/crypto-narratives",
      imageUrl: "https://coin-images.coingecko.com/posts/images/864/large/narratives.png",
      sourceName: "CoinGecko",
      author: "Coingecko",
      postedAt: Date.parse("2026-07-15T09:00:00Z"),
      relatedCoinIds: ["bitcoin", "ethereum", "solana"],
    },
    {
      title: "How to Track New Tokens on Solana, Base, BSC, and 360+ Chains",
      url: "https://www.coingecko.com/learn/how-to-track-new-tokens-onchain",
      imageUrl: "https://coin-images.coingecko.com/posts/images/102135701/large/track.png",
      sourceName: "CoinGecko",
      author: "Ru Jun Ang",
      postedAt: SAMPLE_NOW - 3 * 86_400_000,
      relatedCoinIds: ["solana"],
    },
    {
      title: "What Are Solana Token Accounts: Reclaiming SOL in Your Wallets",
      url: "https://www.coingecko.com/learn/what-are-solana-token-accounts",
      imageUrl: "http://unsafe.example.com/blocked.png",
      sourceName: "CoinGecko",
      author: "Loke Choon Khei",
      postedAt: Date.parse("2026-05-08T03:00:54Z"),
      relatedCoinIds: ["solana"],
    },
    {
      title: "How to Fetch Real-Time Crypto News with Python",
      url: "https://www.coingecko.com/learn/crypto-news-api-python",
      imageUrl: "https://coin-images.coingecko.com/posts/images/102135635/large/python.png",
      sourceName: "CoinGecko",
      author: "Brian Lee",
      postedAt: Date.parse("2026-04-12T18:46:47Z"),
      relatedCoinIds: ["bitcoin", "solana"],
    },
    {
      title: "Fifth Guide Should Be Truncated",
      url: "https://www.coingecko.com/learn/fifth",
      imageUrl: null,
      sourceName: "CoinGecko",
      author: null,
      postedAt: null,
      relatedCoinIds: [],
    },
  ],
  observedAt: SAMPLE_NOW,
  source: "coingecko",
};

describe("FeaturedArticlesPanel", () => {
  it("renders up to 4 live CoinGecko Learn guides with strict image-host checks and places them beneath Latest News", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS);
    const built = buildFeaturedArticles(tokens, SAMPLE_INTEL);
    expect(built).toHaveLength(ARTICLES_LIMIT);
    expect(built[0]?.byline).toBe("CoinGecko");
    expect(built[0]?.published).toBe("Jul 15, 2026");
    expect(built[1]?.byline).toBe("CoinGecko · Ru Jun Ang");
    expect(built[1]?.published).toBe("3 days ago");
    expect(built[2]?.imageUrl).toBeNull();

    const html = markup(<FeaturedArticlesPanel tokens={tokens} intelligence={SAMPLE_INTEL} />);
    expect(html).toContain(">Featured Articles<");
    expect(html).toContain(`href="${COINGECKO_LEARN_URL}"`);
    expect(html).toContain("What Are Crypto Narratives? Top 10 Narratives for 2026 (UPDATED)");
    expect(html).toContain("CoinGecko · Ru Jun Ang");
    expect(html).toContain("Jul 15, 2026");
    expect(html).toContain("3 days ago");
    expect(html).not.toContain("Fifth Guide Should Be Truncated");
    expect(html).not.toContain("unsafe.example.com");
    expect(html).not.toMatch(/ style\s*=/);

    const storefrontHtml = markup(
      <StorefrontView market={null} meta={null} intelligence={SAMPLE_INTEL} />,
    );
    expect(storefrontHtml.indexOf(">Latest News<")).toBeGreaterThan(-1);
    expect(storefrontHtml.indexOf(">Featured Articles<")).toBeGreaterThan(
      storefrontHtml.indexOf(">Latest News<"),
    );
  });

  it("fails closed without rendering synthetic articles when guides are absent", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS);
    expect(markup(<FeaturedArticlesPanel tokens={tokens} intelligence={null} />)).toBe("");
    expect(
      markup(
        <FeaturedArticlesPanel tokens={tokens} intelligence={{ ...SAMPLE_INTEL, articles: [] }} />,
      ),
    ).toBe("");
  });
});
