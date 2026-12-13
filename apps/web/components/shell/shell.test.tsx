import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import {
  BOOKMARKS_KEY,
  DEFAULT_WATCHLIST_MINTS,
  DEFAULT_WATCHLIST_SYMBOLS,
  readBookmarks,
  toggleBookmark,
} from "../../lib/market/bookmarks";
import { markup, structure } from "../../lib/ui/testing";
import { AppHeader } from "./AppHeader";
import { BrandMenu } from "./BrandMenu";
import { CategoryBar } from "./CategoryBar";
import {
  FULL_WATCHLIST_HREF,
  resolveCategoryTabHref,
  resolveWatchlistChips,
  WATCHLIST_SLOTS,
} from "./category-tabs";
import { Footer, footerLines } from "./Footer";
import { HeaderMarketStats } from "./HeaderMarketStats";
import { OPEN_INTRO_EVENT } from "./IntroButton";
import { isCurrent, NavLinks } from "./NavLinks";
import { PrimaryNav } from "./PrimaryNav";
import { SiteMenu } from "./SiteMenu";
import { ThemeToggle } from "./ThemeToggle";
import {
  HEADER_MOBILE_MEDIA,
  nextHeaderHidden,
  nextStatsVisible,
  STATS_HIDE_Y,
  STATS_SHOW_Y,
} from "./useHeaderScroll";
import { WatchlistButtonView } from "./WatchlistButton";

function constructedMeta(): MetaView {
  const decoded = decode(MetaViewSchema, JSON.stringify(META_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

describe("Footer", () => {
  it("renders only the footer lines from meta, linked, opening a new tab safely", () => {
    const html = structure(<Footer lines={constructedMeta().attribution} />);
    expect(html).toBe(
      '<link rel="preload" as="image" href="/brand/coingecko-api.svg"/><footer><div><span><span>Data powered by</span><a href="https://www.coingecko.com/en/api/" target="_blank" rel="noopener noreferrer" title="Powered by CoinGecko API"><img src="/brand/coingecko-api.svg" alt="CoinGecko API" width="1000" height="182"/></a></span></div></footer>',
    );
    expect(html).not.toContain("GeckoTerminal");
  });

  it("falls back to the plan-independent line before meta answers", () => {
    expect(footerLines(null)).toEqual([
      {
        text: "Powered by CoinGecko API",
        href: "https://www.coingecko.com/en/api/",
        where: "footer",
      },
    ]);
    expect(footerLines([])).toHaveLength(1);
  });
});

describe("navigation", () => {
  it.each([
    ["/", "/", true],
    ["/", "/report", false],
    ["/report", "/report", true],
    ["/report", "/report/abc", true],
    ["/report", "/reports", false],
    ["/report", null, false],
  ])("isCurrent(%s, %s) = %s", (href, path, expected) => {
    expect(isCurrent(href, path)).toBe(expected);
  });

  it("marks the current page", () => {
    const html = structure(<NavLinks pathname="/report/r1" />);
    expect(html).toBe(
      '<nav aria-label="Main"><a href="/">Trade</a><a aria-current="page" href="/report">Report</a></nav>',
    );
  });
});

describe("AppHeader", () => {
  it("renders the optional top stats row, brand logo, wordmark, navigation, and actions slot", () => {
    const html = structure(
      <AppHeader
        stats={<span>Global Stats</span>}
        nav={<NavLinks pathname="/" />}
        actions={<ThemeToggle />}
      />,
    );
    expect(html).toContain("Global Stats");
    expect(html.indexOf("Global Stats")).toBeLessThan(html.indexOf("Universal Prime Broker"));
    expect(html).toContain("/brand/logo-on-light.svg");
    expect(html).toContain("/brand/logo-on-dark.svg");
    expect(html).toContain("Universal Prime Broker");
    expect(html).toContain('<a aria-current="page" href="/">Trade</a>');
    expect(html).toContain('aria-label="Toggle color theme"');
  });

  it("renders HeaderMarketStats as a single-row text ticker with floating vertical dividers (no DeFi or dominance)", () => {
    const html = markup(
      <HeaderMarketStats
        initialData={{
          global: {
            activeCryptocurrencies: 20_881,
            marketsCount: 1_527,
            totalMarketCapUsd: 1.819e12,
            totalVolume24hUsd: 53.807e9,
            marketCapChange24hPct: 3.4,
            btcDominancePct: 53.1,
            ethDominancePct: 9.89,
            solDominancePct: 1.9,
          },
          defi: {
            defiMarketCapUsd: 76.9e9,
            tradingVolume24hUsd: 1.85e9,
            defiDominancePct: 4.23,
            topCoinName: "Hyperliquid",
          },
          fearGreed: { value: 15, classification: "Extreme Fear", observedAt: 1_797_120_000_000 },
          cryptoSentiment: { upPct: 64.4, downPct: 35.6 },
          solSentiment: { upPct: 58.2, downPct: 41.8 },
          gainers: [],
          losers: [],
          trending: null,
          trendingPools: [],
          news: [],
          observedAt: 1_797_120_000_000,
          source: "coingecko",
        }}
      />,
    );
    const orderedLabels = [
      ">Coins<",
      ">Exchanges<",
      ">Market Cap<",
      ">24h Volume<",
      ">Crypto Sentiment<",
      ">SOL Sentiment<",
      ">Fear &amp; Greed<",
    ];
    for (const expected of [
      "$1.82T",
      "3.40%",
      "$53.8B",
      ">15<",
      "Extreme Fear",
      "58%",
      "64%",
      "Bullish",
      "20,881",
      "1,527",
      "/tokens/So11111111111111111111111111111111111111112.png",
      ...orderedLabels,
    ]) {
      expect(html).toContain(expected);
    }
    for (let i = 1; i < orderedLabels.length; i++) {
      const prev = orderedLabels[i - 1] ?? "";
      const curr = orderedLabels[i] ?? "";
      expect(html.indexOf(prev)).toBeLessThan(html.indexOf(curr));
    }
    expect(html.indexOf("/tokens/So11111111111111111111111111111111111111112.png")).toBeLessThan(
      html.indexOf(">SOL Sentiment<"),
    );
    expect(nextStatsVisible(true, 0)).toBe(true);
    expect(nextStatsVisible(true, STATS_HIDE_Y - 1)).toBe(true);
    expect(nextStatsVisible(true, STATS_HIDE_Y)).toBe(false);
    expect(nextStatsVisible(false, STATS_HIDE_Y - 1)).toBe(false);
    expect(nextStatsVisible(false, STATS_SHOW_Y + 1)).toBe(false);
    expect(nextStatsVisible(false, STATS_SHOW_Y)).toBe(true);
    expect(html).not.toContain("DeFi Cap");
    expect(html).not.toContain("DeFi 24h Vol");
    expect(html).not.toContain("Dominance");
    expect(html).not.toContain("53.1%");
    expect(html).toContain('<li class="_divItem');
    expect(html).not.toMatch(/ style\s*=/);
    expect(markup(<HeaderMarketStats initialData={null} />)).toBe("");
  });
});

describe("CategoryBar and RootLayout shell", () => {
  it("renders PrimaryNav header (Discover, Category, Market, More) and keeps Home & News in mobile bottom bar", () => {
    const headerHtml = markup(<PrimaryNav pathname="/" />);
    expect(headerHtml.indexOf(">Discover<")).toBeLessThan(headerHtml.indexOf(">Category<"));
    expect(headerHtml.indexOf(">Category<")).toBeLessThan(headerHtml.indexOf(">Market<"));
    expect(headerHtml.indexOf(">Market<")).toBeLessThan(headerHtml.indexOf(">More<"));
    expect(headerHtml).not.toContain(">Home<");
    expect(headerHtml).not.toContain(">News<");
    expect((headerHtml.match(/<svg /g) ?? []).length).toBeGreaterThanOrEqual(7);
    expect(headerHtml).not.toMatch(/ style\s*=/);

    const moreHtml = markup(<PrimaryNav pathname="/news" initialOpenMenu="more" />);
    expect(moreHtml).toContain('aria-label="More"');
    expect(moreHtml).toContain('href="/news"');
    expect(moreHtml).toContain('href="/swap"');
    expect(moreHtml).toContain('href="/perps"');
    expect(moreHtml).toContain("Help and community");

    const mobileHtml = markup(
      <PrimaryNav pathname="/category/stablecoin" variant="bottom" initialOpenMenu="category" />,
    );
    expect(mobileHtml).toContain('aria-label="Mobile navigation"');
    expect(mobileHtml).toContain(">Home<");
    expect(mobileHtml).toContain(">News<");
    expect(mobileHtml).toContain("Stablecoin");
    expect(mobileHtml).toContain('href="/category/meme"');
    expect(mobileHtml).not.toMatch(/ style\s*=/);

    const stableHtml = markup(
      <PrimaryNav pathname="/category/stablecoin" initialOpenMenu="category" />,
    );
    expect(stableHtml).toContain('aria-label="Category"');
    expect(stableHtml).toContain("<span>Stablecoin</span>");
    expect(stableHtml).toContain(">Discover<");
    expect(stableHtml).toContain('href="/category/stablecoin"');
    expect(stableHtml).toContain('href="/category/meme"');
    expect(stableHtml).toContain('href="/category/commodity"');

    const trendingHtml = markup(
      <PrimaryNav pathname="/category/trending" initialOpenMenu="discover" />,
    );
    expect(trendingHtml).toContain(">Category<");
    expect(trendingHtml).toContain("<span>Trending</span>");
    expect(trendingHtml).toContain('href="/category/hot"');
    expect(trendingHtml).toContain('href="/category/gainers"');
    expect(trendingHtml).toContain('href="/new-tokens"');

    const newHtml = markup(<PrimaryNav pathname="/new-tokens" />);
    expect(newHtml).toContain(">Newly Listed</span>");
    expect(newHtml).toContain(">Category<");

    const tokenHtml = markup(<PrimaryNav pathname="/t/SOL" />);
    expect(tokenHtml).toContain(">Category<");
    expect(tokenHtml).toContain(">Discover<");
  });

  it("renders WatchlistButton dropdown with all saved tokens and clear empty-state quick-add flow", () => {
    const populated = markup(
      <WatchlistButtonView initialOpen initialIds={DEFAULT_WATCHLIST_MINTS} />,
    );
    expect(populated).toContain('aria-label="Watchlist"');
    expect(populated).toContain('role="dialog"');
    expect(populated).toContain('href="/bookmarks"');
    for (const symbol of DEFAULT_WATCHLIST_SYMBOLS) {
      expect(populated).toContain(`href="/t/${symbol}"`);
      expect(populated).toContain(`Remove ${symbol} from watchlist`);
    }
    expect(populated).not.toMatch(/ style\s*=/);

    const empty = markup(<WatchlistButtonView initialOpen initialIds={[]} />);
    expect(empty).toContain("Your watchlist is empty");
    expect(empty).toContain("Add SOL to watchlist");
    expect(empty).toContain('href="/markets"');
    expect(empty).not.toMatch(/ style\s*=/);
  });

  it("resolves Primary, Discover, canonical slugs, legacy aliases, and token pages to their active tab", () => {
    expect(resolveCategoryTabHref("/")).toBe("/");
    expect(resolveCategoryTabHref(null)).toBe("/");
    expect(resolveCategoryTabHref("/markets")).toBe("/markets");
    expect(resolveCategoryTabHref("/news")).toBe("/news");
    expect(resolveCategoryTabHref("/news/latest")).toBe("/news");
    expect(resolveCategoryTabHref("/category/trending")).toBe("/category/trending");
    expect(resolveCategoryTabHref("/category/hot")).toBe("/category/hot");
    expect(resolveCategoryTabHref("/category/gainers")).toBe("/category/gainers");
    expect(resolveCategoryTabHref("/category/top-gainers")).toBe("/category/gainers");
    expect(resolveCategoryTabHref("/new-tokens")).toBe("/new-tokens");
    expect(resolveCategoryTabHref("/category/tokens")).toBe("/category/token");
    expect(resolveCategoryTabHref("/category/stables")).toBe("/category/stablecoin");
    expect(resolveCategoryTabHref("/category/stablecoins")).toBe("/category/stablecoin");
    expect(resolveCategoryTabHref("/category/liquid-staking")).toBe("/category/lst");
    expect(resolveCategoryTabHref("/category/lsts")).toBe("/category/lst");
    expect(resolveCategoryTabHref("/category/memes")).toBe("/category/meme");
    expect(resolveCategoryTabHref("/category/stocks")).toBe("/category/stock");
    expect(resolveCategoryTabHref("/category/funds")).toBe("/category/fund");
    expect(resolveCategoryTabHref("/category/commodities")).toBe("/category/commodity");
    expect(resolveCategoryTabHref("/t/cbBTC")).toBe("/category/wrapped");
    expect(resolveCategoryTabHref("/t/AAPLx")).toBe("/category/stock");
    expect(resolveCategoryTabHref("/t/JLP")).toBe("/category/fund");
    expect(resolveCategoryTabHref("/t/GLDx")).toBe("/category/commodity");
  });

  it("renders BrandMenu as a plain homepage link and moves the 4-column Explore menu (with News) into MoreMenu", () => {
    const brandHtml = markup(<BrandMenu />);
    expect(brandHtml).toContain('href="/"');
    expect(brandHtml).not.toContain('aria-haspopup="menu"');

    const moreSource = readFileSync(join(import.meta.dirname, "MoreMenu.tsx"), "utf8");
    for (const href of [
      'href="/"',
      'href="/markets"',
      'href="/news"',
      'href="/swap"',
      'href="/perps"',
      'href="/report"',
      'href="/compare"',
      'href="/providers"',
    ]) {
      expect(moreSource).toContain(href);
    }
    expect(moreSource).toContain("Macro, sentiment, news & 200+ Solana assets");
    expect(moreSource).toContain("Help and community");
  });

  it("renders mobile monogram SVG in BrandMenu and mobile Intro item in SiteMenu dispatching OPEN_INTRO_EVENT", () => {
    const brandHtml = markup(<BrandMenu />);
    expect(brandHtml).toContain('viewBox="80 84 350 348"');
    expect(brandHtml).toContain('width="28"');
    expect(brandHtml).not.toMatch(/ style\s*=/);

    const siteHtml = markup(<SiteMenu initialOpen />);
    expect(siteHtml).toContain('role="menuitem"');
    expect(siteHtml).toContain(">Intro<");
    expect(siteHtml).not.toMatch(/ style\s*=/);

    const siteSource = readFileSync(join(import.meta.dirname, "SiteMenu.tsx"), "utf8");
    expect(siteSource).toContain("OPEN_INTRO_EVENT");
    expect(OPEN_INTRO_EVENT).toBe("pennysia:open-intro");
  });

  it("renders no announcement banner above the navbar in RootLayout", () => {
    const layoutSource = readFileSync(join(import.meta.dirname, "../../app/layout.tsx"), "utf8");
    expect(layoutSource).not.toContain("Announcement");
    expect(layoutSource).not.toContain("ANNOUNCE_COOKIE");
    expect(layoutSource).toContain("await connection()");
  });
});

describe("nextHeaderHidden", () => {
  it("stays visible near top and on negative iOS rubber-band overscroll", () => {
    expect(
      nextHeaderHidden(true, { scrollY: 64, lastY: 20, accumDelta: 0, pinned: false }),
    ).toEqual({ hidden: false, accumDelta: 0 });
    expect(
      nextHeaderHidden(true, { scrollY: -24, lastY: 0, accumDelta: 0, pinned: false }),
    ).toEqual({ hidden: false, accumDelta: 0 });
  });

  it("hides on downward scroll past threshold and reveals immediately on upward scroll", () => {
    expect(
      nextHeaderHidden(false, { scrollY: 140, lastY: 120, accumDelta: 0, pinned: false }),
    ).toEqual({ hidden: true, accumDelta: 0 });

    const step1 = nextHeaderHidden(false, {
      scrollY: 100,
      lastY: 94,
      accumDelta: 0,
      pinned: false,
    });
    expect(step1).toEqual({ hidden: false, accumDelta: 6 });
    const step2 = nextHeaderHidden(step1.hidden, {
      scrollY: 107,
      lastY: 100,
      accumDelta: step1.accumDelta,
      pinned: false,
    });
    expect(step2).toEqual({ hidden: true, accumDelta: 0 });

    expect(
      nextHeaderHidden(true, { scrollY: 130, lastY: 140, accumDelta: 0, pinned: false }),
    ).toEqual({ hidden: false, accumDelta: 0 });
  });

  it("ignores tiny jitter and stays visible whenever pinned is true", () => {
    const j1 = nextHeaderHidden(false, { scrollY: 200, lastY: 197, accumDelta: 0, pinned: false });
    expect(j1).toEqual({ hidden: false, accumDelta: 3 });
    const j2 = nextHeaderHidden(j1.hidden, {
      scrollY: 198,
      lastY: 200,
      accumDelta: j1.accumDelta,
      pinned: false,
    });
    expect(j2).toEqual({ hidden: false, accumDelta: -2 });
    const j3 = nextHeaderHidden(j2.hidden, {
      scrollY: 201,
      lastY: 198,
      accumDelta: j2.accumDelta,
      pinned: false,
    });
    expect(j3).toEqual({ hidden: false, accumDelta: 3 });

    expect(
      nextHeaderHidden(false, { scrollY: 400, lastY: 300, accumDelta: 20, pinned: true }),
    ).toEqual({ hidden: false, accumDelta: 0 });
  });

  it("scopes top and footer navbar scroll-hide strictly to tablet/mobile viewports (<= 1024px)", () => {
    expect(HEADER_MOBILE_MEDIA).toBe("(max-width: 1024px)");
    const headerCss = readFileSync(join(import.meta.dirname, "AppHeader.module.css"), "utf8");
    const headerIdx = headerCss.indexOf("@media (max-width: 1024px)");
    expect(headerIdx).toBeGreaterThan(0);
    expect(headerCss.slice(0, headerIdx)).not.toContain(".headerHidden");
    expect(headerCss.slice(headerIdx)).toContain(".headerHidden");

    const navCss = readFileSync(join(import.meta.dirname, "PrimaryNav.module.css"), "utf8");
    const navIdx = navCss.indexOf("@media (max-width: 1024px)");
    expect(navIdx).toBeGreaterThan(0);
    expect(navCss.slice(0, navIdx)).not.toContain(".navBottomHidden");
    expect(navCss.slice(navIdx)).toContain(".navBottomHidden");
  });
});

describe("default watchlist and popup backdrop standardization", () => {
  it("seeds 3 default tokens (SOL, USDT, cbBTC), caps navbar chips at 5 with More -> /bookmarks, and honors empty state", () => {
    expect(DEFAULT_WATCHLIST_SYMBOLS).toEqual(["SOL", "USDT", "cbBTC"]);
    expect(DEFAULT_WATCHLIST_MINTS).toHaveLength(3);
    expect(WATCHLIST_SLOTS).toBe(5);
    expect(FULL_WATCHLIST_HREF).toBe("/bookmarks");

    const ssrIds = readBookmarks();
    expect(ssrIds.size).toBe(3);
    for (const mint of DEFAULT_WATCHLIST_MINTS) {
      expect(ssrIds.has(mint)).toBe(true);
    }

    const mints7 = REVIEWED_TOKENS.slice(0, 7).map((t) => t.mint);
    expect(resolveWatchlistChips(new Set(mints7.slice(0, 3)))).toMatchObject({
      overflow: false,
      savedCount: 3,
    });
    expect(resolveWatchlistChips(new Set(mints7.slice(0, 4)))).toMatchObject({
      overflow: false,
      savedCount: 4,
    });
    const five = resolveWatchlistChips(new Set(mints7.slice(0, 5)));
    expect(five.overflow).toBe(true);
    expect(five.shown).toHaveLength(5);
    const seven = resolveWatchlistChips(new Set(mints7));
    expect(seven).toMatchObject({ overflow: true, savedCount: 7 });
    expect(seven.shown).toHaveLength(5);

    const storage = new Map<string, string>();
    const events: string[] = [];
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value),
        },
        dispatchEvent: (event: Event) => {
          events.push(event.type);
          return true;
        },
      },
    });
    try {
      expect(readBookmarks().size).toBe(3);
      for (const mint of DEFAULT_WATCHLIST_MINTS) toggleBookmark(mint);
      expect(storage.get(BOOKMARKS_KEY)).toBe("[]");
      expect(readBookmarks().size).toBe(0);
      expect(events).toHaveLength(3);
      storage.delete(BOOKMARKS_KEY);
      expect(readBookmarks().size).toBe(3);
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
    }

    const defaultBarHtml = markup(<CategoryBar pathname="/" />);
    expect(defaultBarHtml).not.toContain('aria-label="Watchlist"');
    expect(defaultBarHtml).not.toContain('href="/bookmarks"');
    const dropdownHtml = markup(<WatchlistButtonView initialOpen />);
    expect(dropdownHtml).toContain('href="/bookmarks"');
    expect(dropdownHtml).toContain("+ Add more tokens");
  });

  it("applies canonical overlay, blur, and stuck-header tokens across modal backdrops and sticky rail", () => {
    const read = (p: string) => readFileSync(join(import.meta.dirname, p), "utf8");
    const tokens = read("../../styles/tokens.css");
    expect(tokens).toContain("--overlay: rgb(10 10 10 / 0.2);");
    expect(tokens).toContain("--overlay: rgb(0 0 0 / 0.3);");
    expect(tokens).toContain("--overlay-blur: 4px;");
    expect(tokens).toContain(
      "--header-stuck-h: calc(var(--card-gap) + var(--search-gap) + var(--topbar-h) + 1px);",
    );
    expect(read("../home/HeroSpotlight.module.css")).toContain(
      "top: calc(var(--header-stuck-h) + 16px);",
    );
    for (const rel of [
      "../wallet/SignInModal.module.css",
      "./IntroButton.module.css",
      "../account/Account.module.css",
      "../token/TokenPickerDialog.module.css",
      "../token/depth/Depth.module.css",
      "../report/FillDrawer.module.css",
    ]) {
      const css = read(rel);
      expect(css, rel).toContain("background: var(--overlay);");
      expect(css, rel).toContain("backdrop-filter: blur(var(--overlay-blur));");
    }
  });
});
