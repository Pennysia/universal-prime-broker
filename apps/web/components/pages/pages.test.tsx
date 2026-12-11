import type { WalletBalances } from "@upb/core/contract/balances";
import { lamports, raw, unixMs, wallet } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import BookmarksPage from "../../app/bookmarks/page";
import CategoryPage, { generateMetadata as categoryMetadata } from "../../app/category/[slug]/page";
import ComparePage from "../../app/compare/page";
import PortfolioPage from "../../app/portfolio/page";
import sitemap from "../../app/sitemap";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { WalletProvider } from "../../lib/wallet/WalletProvider";
import {
  computeUnifiedEquityText,
  type PerpsAccountWire,
  perpManageHref,
} from "../account/perps-account-api";
import { BookmarksView } from "./BookmarksView";
import { CategoryView } from "./CategoryView";
import { CompareView, parseCompareSymbols } from "./CompareView";
import {
  CATEGORY_PAGES,
  filterCategoryTokens,
  MAG7_SYMBOLS,
  resolveCategorySlug,
  sortCategoryTokens,
} from "./category-slugs";
import { buildTokensCsv } from "./csv-export";
import { PortfolioView } from "./PortfolioView";
import { buildPortfolioSummary, holdingUsdValue, SOL_MINT } from "./portfolio-math";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const TEST_WALLET = wallet("11111111111111111111111111111111");

const SPARK_UP = Array.from({ length: 30 }, (_, i) => 100 + i * 0.5);
const SPARK_DOWN = Array.from({ length: 30 }, (_, i) => 100 - i * 0.3);

const SAMPLE_MARKET: readonly TokenMarketData[] = [
  {
    mint: SOL_MINT,
    priceUsd: 185.5,
    change1hPct: 0.42,
    change24hPct: 4.18,
    change7dPct: 11.2,
    marketCapUsd: 88_000_000_000,
    volume24hUsd: 4_200_000_000,
    high24hUsd: 189.2,
    low24hUsd: 177.1,
    sparkline7d: SPARK_UP,
    observedAt: 1_760_000_000_000,
  },
  {
    mint: USDC_MINT,
    priceUsd: 1.0,
    change1hPct: 0.0,
    change24hPct: 0.01,
    change7dPct: 0.0,
    marketCapUsd: 60_000_000_000,
    volume24hUsd: 7_500_000_000,
    high24hUsd: 1.001,
    low24hUsd: 0.999,
    sparkline7d: SPARK_UP,
    observedAt: 1_760_000_000_000,
  },
  {
    mint: JUP_MINT,
    priceUsd: 0.92,
    change1hPct: -0.25,
    change24hPct: -2.4,
    change7dPct: 6.1,
    marketCapUsd: 1_250_000_000,
    volume24hUsd: 210_000_000,
    high24hUsd: 0.96,
    low24hUsd: 0.89,
    sparkline7d: SPARK_DOWN,
    observedAt: 1_760_000_000_000,
  },
];

describe("/compare page and helpers", () => {
  it("parses ?tokens= query params case-insensitively with deduplication and max 4 cap", () => {
    expect(parseCompareSymbols(undefined)).toEqual(["SOL", "JUP", "RAY", "mSOL"]);
    expect(parseCompareSymbols("sol,jup,SOL")).toEqual(["SOL", "JUP"]);
    expect(parseCompareSymbols("msol,bonk,wif,ray,jto")).toEqual(["mSOL", "BONK", "WIF", "RAY"]);
    expect(parseCompareSymbols("unknown,nope")).toEqual(["SOL", "JUP", "RAY", "mSOL"]);
  });

  it("renders /compare page with ?tokens=SOL,JUP and zero inline styles", async () => {
    const node = await ComparePage({
      searchParams: Promise.resolve({ tokens: "SOL,JUP" }),
    });
    const html = markup(<ApiProvider>{node}</ApiProvider>);
    expect(html).toContain("<h1>Compare tokens</h1>");
    expect(html).toContain("2 / 4 selected");
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain('href="/t/JUP"');
    expect(html).toContain("24h High / Low");
    expect(html).toContain("SPL Token");
    expect(html).toContain("Trade →");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders CompareView with live market curves and fail-closed dashes", () => {
    const html = markup(
      <ApiProvider>
        <CompareView initialSymbols={["SOL", "JUP", "RAY"]} initialMarket={SAMPLE_MARKET} />
      </ApiProvider>,
    );
    expect(html).toContain("7-day normalized comparison of SOL, JUP");
    expect(html).toContain("Rank by market cap");
    expect(html).toContain("#1");
    expect(html).toContain("$185.50");
    expect(html).toContain("$0.9200");
    expect(html).toContain("—");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("/portfolio page and bigint valuation", () => {
  it("computes bigint balances and fail-closed USD values accurately", () => {
    expect(holdingUsdValue(2_500_000_000n, 9, 200)).toBeCloseTo(500, 6);
    expect(holdingUsdValue(1_000_000n, 6, null)).toBeNull();

    const balances: WalletBalances = {
      owner: TEST_WALLET,
      lamports: lamports(2_000_000_000n),
      tokens: {
        [SOL_MINT]: raw(500_000_000n),
        [USDC_MINT]: raw(1_250_000_000n),
        [JUP_MINT]: raw(100_000_000n),
      },
      fetchedAt: unixMs(1_760_000_000_000),
    };
    const enriched = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);
    const summary = buildPortfolioSummary(balances, enriched);

    expect(summary.solRaw).toBe(2_500_000_000n);
    expect(summary.solBalanceText).toBe("2.5 SOL");
    expect(summary.cashUsdcText).toBe("$1,250");
    expect(summary.holdings).toHaveLength(3);
    expect(summary.holdings[0]?.token.symbol).toBe("USDC");
    expect(summary.holdings[0]?.sharePct).toBeGreaterThan(60);
    expect(summary.totalReviewedUsd).toBeCloseTo(1250 + 2.5 * 185.5 + 100 * 0.92, 2);
    expect(summary.unpricedCount).toBe(0);

    const csv = buildTokensCsv(enriched.slice(0, 2));
    expect(csv).toContain("Symbol,Name,Mint,Category,Price (USD)");
    expect(csv).toContain("SOL,Solana,");
  });

  it("fails closed to null total when held tokens have no live prices", () => {
    const balances: WalletBalances = {
      owner: TEST_WALLET,
      lamports: lamports(1_000_000_000n),
      tokens: {},
      fetchedAt: unixMs(1_760_000_000_000),
    };
    const summary = buildPortfolioSummary(balances, enrichTokens(REVIEWED_TOKENS));
    expect(summary.totalReviewedUsd).toBeNull();
    expect(summary.unpricedCount).toBe(1);
  });

  it("renders disconnected /portfolio page with WalletButton and zero inline styles", async () => {
    const node = await PortfolioPage({ searchParams: Promise.resolve({}) });
    const html = markup(
      <ApiProvider>
        <WalletProvider>{node}</WalletProvider>
      </ApiProvider>,
    );
    expect(html).toContain("<h1>Portfolio</h1>");
    expect(html).toContain("Connect a wallet to view your holdings");
    expect(html).toContain("zero custody");
    expect(html).toContain("Connect");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders connected PortfolioView with Fill Report link, holdings table, and Watchlist tab", () => {
    const balances: WalletBalances = {
      owner: TEST_WALLET,
      lamports: lamports(3_000_000_000n),
      tokens: { [USDC_MINT]: raw(500_000_000n) },
      fetchedAt: unixMs(1_760_000_000_000),
    };
    const connectedState = {
      status: "connected" as const,
      name: "Phantom",
      address: TEST_WALLET,
      error: null,
    };

    const holdingsHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <PortfolioView
            walletOverride={connectedState}
            initialBalances={balances}
            initialMarket={SAMPLE_MARKET}
            initialBookmarks={new Set([SOL_MINT])}
          />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(holdingsHtml).toContain("Run Fill Report →");
    expect(holdingsHtml).toContain(`/report?wallet=${TEST_WALLET}`);
    expect(holdingsHtml).toContain("Total reviewed value");
    expect(holdingsHtml).toContain("24h weighted");
    expect(holdingsHtml).toContain("Allocation by category");
    expect(holdingsHtml).toContain("Watchlist top movers (24h)");
    expect(holdingsHtml).toContain("Fill-Quality Audit");
    expect(holdingsHtml).toContain("Audit fills →");
    expect(holdingsHtml).toContain("Cash (USDC)");
    expect(holdingsHtml).toContain("$500");
    expect(holdingsHtml).toContain("Deposit");
    expect(holdingsHtml).toContain("Withdraw");
    expect(holdingsHtml).toContain("3 SOL");
    expect(holdingsHtml).toContain("Swap →");
    expect(holdingsHtml).not.toMatch(/ style\s*=/);

    const watchlistHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <PortfolioView
            initialTab="watchlist"
            walletOverride={connectedState}
            initialMarket={SAMPLE_MARKET}
            initialBookmarks={new Set([SOL_MINT, JUP_MINT])}
          />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(watchlistHtml).toContain("Trade →");
    expect(watchlistHtml).toContain("SOL 24h trend");
    expect(watchlistHtml).toContain("JUP 24h trend");
    expect(watchlistHtml).not.toMatch(/ style\s*=/);

    const samplePerps: PerpsAccountWire = {
      wallet: TEST_WALLET,
      totalCollateralUsd: "1200.50",
      totalUnrealizedPnlUsd: "45.25",
      observedAt: 1_760_000_000_000,
      venues: [
        {
          venue: "pacifica",
          ok: true,
          initialized: true,
          collateralUsd: "1200.50",
          unrealizedPnlUsd: "45.25",
          positionCount: 2,
        },
        {
          venue: "phoenix",
          ok: true,
          initialized: false,
          collateralUsd: "0",
          unrealizedPnlUsd: "0",
          positionCount: 0,
        },
      ],
      positions: [
        {
          venue: "pacifica",
          symbol: "BTC",
          side: "long",
          sizeBase: "0.05",
          entryPriceUsd: "95000",
          markPriceUsd: "95905",
          collateralUsd: "1000",
          unrealizedPnlUsd: "45.25",
          fundingUsd: "-1.10",
          liquidationPriceUsd: "76000",
          isolated: false,
        },
        {
          venue: "pacifica",
          symbol: "kBONK",
          side: "short",
          sizeBase: "1000",
          entryPriceUsd: "0.025",
          markPriceUsd: "0.025",
          collateralUsd: "200.50",
          unrealizedPnlUsd: "0",
          fundingUsd: "0.25",
          liquidationPriceUsd: "0.032",
          isolated: true,
        },
      ],
    };

    expect(perpManageHref("BTC", 5)).toBe("/t/cbBTC?leverage=5");
    expect(perpManageHref("kBONK", 5)).toBe("/t/BONK?leverage=5");
    expect(perpManageHref("XAU", 5)).toBe("/t/GLDx?leverage=5");
    expect(computeUnifiedEquityText(1000, samplePerps)).toBe("$2,245.75");

    const positionsHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <PortfolioView
            initialTab="positions"
            walletOverride={connectedState}
            initialBalances={balances}
            initialMarket={SAMPLE_MARKET}
            initialPerpsAccount={samplePerps}
          />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(positionsHtml).toContain("Total unified equity");
    expect(positionsHtml).toContain("Perp margin &amp; PnL");
    expect(positionsHtml).toContain("$1,200.50");
    expect(positionsHtml).toContain("+$45.25");
    expect(positionsHtml).toContain("BTC-PERP");
    expect(positionsHtml).toContain('href="/t/cbBTC?leverage=5"');
    expect(positionsHtml).toContain('href="/t/BONK?leverage=5"');
    expect(positionsHtml).toContain("Manage / Trade →");
    expect(positionsHtml).not.toMatch(/ style\s*=/);
  });
});

describe("/bookmarks page", () => {
  it("renders empty state with quick bookmark buttons and zero inline styles", () => {
    const html = markup(
      <ApiProvider>
        <BookmarksPage />
      </ApiProvider>,
    );
    expect(html).toContain("<h1>Watchlist</h1>");
    expect(html).toContain("0 tokens");
    expect(html).toContain("Explore all tokens");
    expect(html).toContain("+ SOL");
    expect(html).toContain("+ JUP");
    expect(html).toContain("+ BONK");
    expect(html).toContain("+ mSOL");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders saved token cards with verified badge, price, ChangeBadge, and DotSpark", () => {
    const html = markup(
      <ApiProvider>
        <BookmarksView
          initialMarket={SAMPLE_MARKET}
          initialBookmarks={new Set([SOL_MINT, JUP_MINT])}
        />
      </ApiProvider>,
    );
    expect(html).toContain("2 tokens");
    expect(html).toContain("/brand/verified-badge.png");
    expect(html).toContain("Remove SOL from watchlist");
    expect(html).toContain("$185.50");
    expect(html).toContain("SOL 24h price trend");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("/category/[slug] pages", () => {
  it("resolves all 10 canonical slugs and backward-compatible aliases, and rejects unknown slugs", () => {
    const canonical = [
      "trending",
      "hot",
      "token",
      "stablecoin",
      "wrapped",
      "lst",
      "meme",
      "stock",
      "fund",
      "commodity",
    ];
    expect(CATEGORY_PAGES.map((p) => p.slug)).toEqual(canonical);
    for (const slug of canonical) {
      expect(resolveCategorySlug(slug)?.slug).toBe(slug);
    }

    const aliases: readonly [string, string][] = [
      ["tokens", "token"],
      ["stables", "stablecoin"],
      ["stablecoins", "stablecoin"],
      ["memes", "meme"],
      ["lsts", "lst"],
      ["liquid-staking", "lst"],
      ["stocks", "stock"],
      ["funds", "fund"],
      ["commodities", "commodity"],
    ];
    for (const [alias, expected] of aliases) {
      expect(resolveCategorySlug(alias)?.slug).toBe(expected);
    }
    expect(resolveCategorySlug("unknown-category")).toBeNull();
  });

  it("sorts missing values last when ranking category tokens", () => {
    const enriched = enrichTokens(REVIEWED_TOKENS, SAMPLE_MARKET);
    const def = resolveCategorySlug("trending");
    expect(def).not.toBeNull();
    if (def !== null) {
      const sorted = sortCategoryTokens(filterCategoryTokens(def, enriched), "volume");
      expect(sorted[0]?.symbol).toBe("USDC");
      expect(sorted[1]?.symbol).toBe("SOL");
      expect(sorted[2]?.symbol).toBe("JUP");
      expect(sorted.at(-1)?.volume24hUsd).toBeNull();
    }
  });

  it("renders canonical and alias category pages with stats, bundle anchors, and zero inline styles", async () => {
    const tokenNode = await CategoryPage({ params: Promise.resolve({ slug: "tokens" }) });
    const tokenHtml = markup(<ApiProvider>{tokenNode}</ApiProvider>);
    expect(tokenHtml).toContain("Store");
    expect(tokenHtml).toContain("<h1>Token</h1>");
    expect(tokenHtml).toContain("Combined market cap");
    expect(tokenHtml).toContain("24h category move");
    expect(tokenHtml).toContain('id="bundle"');
    expect(tokenHtml).toContain("Token bundle");
    expect(tokenHtml).toContain("Export CSV");
    expect(tokenHtml).toContain('href="/t/SOL"');
    expect(tokenHtml).not.toMatch(/ style\s*=/);

    const stockNode = await CategoryPage({ params: Promise.resolve({ slug: "stock" }) });
    const stockHtml = markup(<ApiProvider>{stockNode}</ApiProvider>);
    expect(stockHtml).toContain("<h1>Stock</h1>");
    expect(stockHtml).toContain('id="bundle-mag7"');
    expect(stockHtml).toContain("Mag 7 bundle");
    expect(stockHtml).toContain('id="bundle"');
    expect(stockHtml).toContain("Stock bundle");
    for (const sym of MAG7_SYMBOLS) {
      expect(stockHtml).toContain(`href="/t/${sym}"`);
    }
    expect(stockHtml).toContain('href="/compare?tokens=');
    expect(stockHtml).toContain('href="/swap"');
    expect(stockHtml).not.toMatch(/ style\s*=/);

    const stableNode = await CategoryPage({ params: Promise.resolve({ slug: "stablecoin" }) });
    const stableHtml = markup(<ApiProvider>{stableNode}</ApiProvider>);
    expect(stableHtml).toContain("<h1>Stablecoin</h1>");
    expect(stableHtml).not.toContain('id="bundle"');
    expect(stableHtml).not.toMatch(/ style\s*=/);

    const fundNode = await CategoryPage({ params: Promise.resolve({ slug: "fund" }) });
    const fundHtml = markup(<ApiProvider>{fundNode}</ApiProvider>);
    expect(fundHtml).toContain("<h1>Fund</h1>");
    expect(fundHtml).toContain('href="/t/JLP"');
    expect(fundHtml).not.toContain('id="bundle"');

    const commodityNode = await CategoryPage({ params: Promise.resolve({ slug: "commodity" }) });
    const commodityHtml = markup(<ApiProvider>{commodityNode}</ApiProvider>);
    expect(commodityHtml).toContain("<h1>Commodity</h1>");
    expect(commodityHtml).toContain('href="/t/GLDx"');
    expect(commodityHtml).not.toContain('id="bundle"');

    const trendingNode = await CategoryPage({ params: Promise.resolve({ slug: "trending" }) });
    const trendingHtml = markup(<ApiProvider>{trendingNode}</ApiProvider>);
    expect(trendingHtml).toContain("<h1>Trending</h1>");
    expect(trendingHtml).toContain("24h volume");
    expect(trendingHtml).toContain('href="/category/stablecoin"');
    expect(trendingHtml).toContain('href="/category/wrapped"');
    expect(trendingHtml).toContain('href="/category/stock"');
    expect(trendingHtml).not.toMatch(/ style\s*=/);

    const def = resolveCategorySlug("hot");
    expect(def).not.toBeNull();
    if (def !== null) {
      const hotHtml = markup(
        <ApiProvider>
          <CategoryView category={def} initialMarket={SAMPLE_MARKET} />
        </ApiProvider>,
      );
      expect(hotHtml).toContain("<h1>Hot</h1>");
      expect(hotHtml).toContain("$185.50");
      expect(hotHtml).not.toMatch(/ style\s*=/);
    }

    const meta = await categoryMetadata({ params: Promise.resolve({ slug: "unknown" }) });
    expect(meta.title).toContain("Category not found");
  });

  it("includes all 10 category pages and all reviewed tokens in sitemap.ts", () => {
    const urls = new Set(sitemap().map((entry) => entry.url));
    expect(REVIEWED_TOKENS.length).toBeGreaterThanOrEqual(67);
    for (const cat of CATEGORY_PAGES) {
      expect(urls.has(`https://pennysia.com/category/${cat.slug}`)).toBe(true);
    }
    for (const token of REVIEWED_TOKENS) {
      expect(urls.has(`https://pennysia.com/t/${encodeURIComponent(token.symbol)}`)).toBe(true);
    }
  });
});
