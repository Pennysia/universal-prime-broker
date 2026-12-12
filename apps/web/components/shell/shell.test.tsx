import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { describe, expect, it } from "vitest";
import { markup, structure } from "../../lib/ui/testing";
import { AppHeader } from "./AppHeader";
import { BrandMenu } from "./BrandMenu";
import { CategoryBar } from "./CategoryBar";
import { resolveCategoryTabHref } from "./category-tabs";
import { Footer, footerLines } from "./Footer";
import { OPEN_INTRO_EVENT } from "./IntroButton";
import { isCurrent, NavLinks } from "./NavLinks";
import { SiteMenu } from "./SiteMenu";
import { ThemeToggle } from "./ThemeToggle";
import { nextHeaderHidden } from "./useHeaderScroll";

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
  it("renders the brand logo, wordmark, navigation, and actions slot", () => {
    const html = structure(<AppHeader nav={<NavLinks pathname="/" />} actions={<ThemeToggle />} />);
    expect(html).toContain("/brand/logo-on-light.svg");
    expect(html).toContain("/brand/logo-on-dark.svg");
    expect(html).toContain("Universal Prime Broker");
    expect(html).toContain('<a aria-current="page" href="/">Trade</a>');
    expect(html).toContain('aria-label="Toggle color theme"');
  });
});

describe("CategoryBar and RootLayout shell", () => {
  it("renders Primary (Home, Market, News) leftmost before fire-icon Discover, all 8 Type tabs, and Watchlist", () => {
    const html = markup(<CategoryBar pathname="/" />);
    for (const href of [
      'href="/"',
      'href="/markets"',
      'href="/news"',
      'href="/category/trending"',
      'href="/category/hot"',
      'href="/new-tokens"',
      'href="/category/token"',
      'href="/category/stablecoin"',
      'href="/category/wrapped"',
      'href="/category/lst"',
      'href="/category/meme"',
      'href="/category/stock"',
      'href="/category/fund"',
      'href="/category/commodity"',
      'href="/#explore"',
    ]) {
      expect(html).toContain(href);
    }
    for (const movedHref of [
      'href="/swap"',
      'href="/perps"',
      'href="/compare"',
      'href="/providers"',
      'href="/report"',
      'href="/t/SOL"',
    ]) {
      expect(html).not.toContain(movedHref);
    }
    expect(html.indexOf(">Home<")).toBeLessThan(html.indexOf(">Market<"));
    expect(html.indexOf(">Market<")).toBeLessThan(html.indexOf(">News<"));
    expect(html.indexOf(">News<")).toBeLessThan(html.indexOf('title="Discover"'));
    expect(html.indexOf('title="Discover"')).toBeLessThan(html.indexOf(">Trending<"));
    expect(html).toMatch(/aria-current="page"[^>]*href="\/"[^>]*>Home</);
    expect(html).not.toMatch(/aria-current="page"[^>]*>Trending</);
    expect(html).toContain(">Trending</a>");
    expect(html).toContain(">Hot</a>");
    expect(html).toContain(">New</a>");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/ style\s*=/);

    const marketHtml = markup(<CategoryBar pathname="/markets" />);
    expect(marketHtml).toMatch(/aria-current="page"[^>]*href="\/markets"[^>]*>Market</);
    const newsHtml = markup(<CategoryBar pathname="/news" />);
    expect(newsHtml).toMatch(/aria-current="page"[^>]*href="\/news"[^>]*>News</);
  });

  it("resolves Primary, Discover, canonical slugs, legacy aliases, and token pages to their active tab", () => {
    expect(resolveCategoryTabHref("/")).toBe("/");
    expect(resolveCategoryTabHref(null)).toBe("/");
    expect(resolveCategoryTabHref("/markets")).toBe("/markets");
    expect(resolveCategoryTabHref("/news")).toBe("/news");
    expect(resolveCategoryTabHref("/news/latest")).toBe("/news");
    expect(resolveCategoryTabHref("/category/trending")).toBe("/category/trending");
    expect(resolveCategoryTabHref("/category/hot")).toBe("/category/hot");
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

  it("includes Home, Markets, Swap, Perps, Fill Report, Compare, and Providers in BrandMenu Explore column", () => {
    const brandSource = readFileSync(join(import.meta.dirname, "BrandMenu.tsx"), "utf8");
    for (const href of [
      'href="/"',
      'href="/markets"',
      'href="/swap"',
      'href="/perps"',
      'href="/report"',
      'href="/compare"',
      'href="/providers"',
    ]) {
      expect(brandSource).toContain(href);
    }
    expect(brandSource).toContain("Macro, sentiment, news & 200+ Solana assets");
    expect(brandSource).toContain("Help and community");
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
});
