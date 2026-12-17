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
import { IntroButton, OPEN_INTRO_EVENT } from "./IntroButton";
import { LanguageButton } from "./LanguageButton";
import { isCurrent, NavLinks } from "./NavLinks";
import { SiteMenu } from "./SiteMenu";
import { ThemeToggle } from "./ThemeToggle";
import { HEADER_MOBILE_MEDIA, nextHeaderHidden } from "./useHeaderScroll";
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
    const html = structure(<NavLinks pathname="/explore/tokens" />);
    expect(html).toBe(
      '<nav aria-label="Main"><a href="/">Trade</a><a aria-current="page" href="/explore">Explore</a></nav>',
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
    expect(html.indexOf("Universal Prime Broker")).toBeLessThan(html.indexOf("Global Stats"));
    expect(html).toContain("/brand/logo-on-light.svg");
    expect(html).toContain("/brand/logo-on-dark.svg");
    expect(html).toContain("Universal Prime Broker");
    expect(html).toContain('<a aria-current="page" href="/">Trade</a>');
    expect(html).toContain('aria-label="Toggle color theme"');
  });
});

describe("CategoryBar and RootLayout shell", () => {
  it("renders WatchlistButton dropdown with all saved tokens and clear empty-state quick-add flow", () => {
    const populated = markup(
      <WatchlistButtonView initialOpen initialIds={DEFAULT_WATCHLIST_MINTS} />,
    );
    expect(populated).toContain('aria-label="Watchlist"');
    expect(populated).toContain('role="dialog"');
    expect(populated).toContain('href="/bookmarks"');
    expect(populated).toContain('href="/explore"');
    for (const symbol of DEFAULT_WATCHLIST_SYMBOLS) {
      expect(populated).toContain(`href="/t/${symbol}"`);
      expect(populated).toContain(`Remove ${symbol} from watchlist`);
    }
    expect(populated).not.toMatch(/ style\s*=/);

    const empty = markup(<WatchlistButtonView initialOpen initialIds={[]} />);
    expect(empty).toContain("Your watchlist is empty");
    expect(empty).toContain("Add SOL to watchlist");
    expect(empty).toContain('href="/explore"');
    expect(empty).not.toMatch(/ style\s*=/);
  });

  it("resolves Primary, Discover, canonical slugs, legacy aliases, and token pages to their active tab", () => {
    expect(resolveCategoryTabHref("/")).toBe("/");
    expect(resolveCategoryTabHref(null)).toBe("/");
    expect(resolveCategoryTabHref("/explore")).toBe("/explore");
    expect(resolveCategoryTabHref("/markets")).toBe("/explore?tab=markets");
    expect(resolveCategoryTabHref("/news")).toBe("/explore?tab=markets&section=news");
    expect(resolveCategoryTabHref("/news/latest")).toBe("/explore?tab=markets&section=news");
    expect(resolveCategoryTabHref("/category/trending")).toBe("/explore?tab=rankings#trending");
    expect(resolveCategoryTabHref("/category/hot")).toBe("/explore?tab=rankings#trending");
    expect(resolveCategoryTabHref("/category/gainers")).toBe("/explore?tab=rankings#gainers");
    expect(resolveCategoryTabHref("/category/top-gainers")).toBe("/explore?tab=rankings#gainers");
    expect(resolveCategoryTabHref("/new-tokens")).toBe("/new-tokens");
    expect(resolveCategoryTabHref("/category/tokens")).toBe("/explore?cat=token");
    expect(resolveCategoryTabHref("/category/stables")).toBe("/explore?cat=stable");
    expect(resolveCategoryTabHref("/category/stablecoins")).toBe("/explore?cat=stable");
    expect(resolveCategoryTabHref("/category/liquid-staking")).toBe("/explore?cat=lst");
    expect(resolveCategoryTabHref("/category/lsts")).toBe("/explore?cat=lst");
    expect(resolveCategoryTabHref("/category/memes")).toBe("/explore?cat=meme");
    expect(resolveCategoryTabHref("/category/stocks")).toBe("/explore?cat=stock");
    expect(resolveCategoryTabHref("/category/funds")).toBe("/explore?cat=fund");
    expect(resolveCategoryTabHref("/category/commodities")).toBe("/explore?cat=commodity");
    expect(resolveCategoryTabHref("/t/cbBTC")).toBe("/explore?cat=wrapped");
    expect(resolveCategoryTabHref("/t/AAPLx")).toBe("/explore?cat=stock");
    expect(resolveCategoryTabHref("/t/JLP")).toBe("/explore?cat=token");
    expect(resolveCategoryTabHref("/t/SPYx")).toBe("/explore?cat=fund");
    expect(resolveCategoryTabHref("/t/GLDx")).toBe("/explore?cat=commodity");
  });

  it("renders BrandMenu as a plain homepage link and uses a compact 2-column MoreMenu", () => {
    const brandHtml = markup(<BrandMenu />);
    expect(brandHtml).toContain('href="/"');
    expect(brandHtml).not.toContain('aria-haspopup="menu"');

    const moreSource = readFileSync(join(import.meta.dirname, "MoreMenu.tsx"), "utf8");
    for (const s of [
      'href="/perps"',
      'label="Perps Analytics"',
      'href="/compare"',
      'href="/faq"',
      "Research &amp; Info",
    ]) {
      expect(moreSource).toContain(s);
    }
    for (const removed of [
      ">Trade</legend>",
      ">Analytics</legend>",
      'href="/"',
      'href="/swap"',
      'href="/report"',
      'href="/markets"',
      'href="/screener"',
      'href="/explore?tab=markets"',
      'href="/explore?tab=rankings"',
      'href="/explore?tab=providers"',
      'href="/methodology"',
      'href="/status"',
      'href="/help"',
      'href="/terms"',
      'href="/privacy"',
    ]) {
      expect(moreSource).not.toContain(removed);
    }
  });

  it("renders full Pennysia logo in BrandMenu across all viewports and mobile Intro item in SiteMenu dispatching OPEN_INTRO_EVENT", () => {
    const brandHtml = markup(<BrandMenu />);
    expect(brandHtml).toContain("/brand/logo-on-light.svg");
    expect(brandHtml).toContain("/brand/logo-on-dark.svg");
    expect(brandHtml).not.toContain("logoMarkMobile");
    expect(brandHtml).not.toMatch(/ style\s*=/);

    const siteHtml = markup(<SiteMenu initialOpen />);
    expect(siteHtml).toContain('role="dialog"');
    expect(siteHtml).toContain('aria-modal="true"');
    expect(siteHtml).toContain('aria-label="Close"');
    expect(siteHtml).toContain('role="menuitem"');
    expect(siteHtml).toContain(">Intro<");
    expect(siteHtml).not.toContain('href="/portfolio"');
    expect(siteHtml).toContain('href="/bookmarks"');
    expect(siteHtml).toContain('aria-label="Toggle color theme"');
    expect(siteHtml).not.toContain("switchKnob");
    // Items already present in MoreMenu are not duplicated in the hamburger SiteMenu.
    expect(siteHtml).not.toContain('href="/swap"');
    expect(siteHtml).not.toContain('href="/report"');
    expect(siteHtml).not.toContain('href="/providers#status"');
    expect(siteHtml).not.toMatch(/ style\s*=/);

    const langHtml = markup(<LanguageButton initialOpen />);
    expect(langHtml).toContain('aria-label="Language: English"');
    expect(langHtml).toContain('width="22"');
    expect(langHtml).not.toContain(">EN<");
    expect(langHtml).toContain(">English<");
    expect(langHtml).not.toMatch(/ style\s*=/);

    const themeHtml = markup(<ThemeToggle />);
    expect(themeHtml).toContain('width="22"');
    expect(themeHtml).not.toMatch(/ style\s*=/);

    const langCss = readFileSync(join(import.meta.dirname, "LanguageButton.module.css"), "utf8");
    const themeCss = readFileSync(join(import.meta.dirname, "ThemeToggle.module.css"), "utf8");
    expect(langCss).toContain("background: transparent;");
    expect(langCss).not.toContain("background: var(--well);");
    expect(themeCss).toContain("background: transparent;");
    expect(themeCss).not.toContain("background: var(--well);");

    const tokensCss = readFileSync(join(import.meta.dirname, "../../styles/tokens.css"), "utf8");
    const globalsCss = readFileSync(join(import.meta.dirname, "../../app/globals.css"), "utf8");
    expect(tokensCss).toContain("--gutter: 0px;");
    expect(globalsCss).toContain("padding: var(--page-top-gap) 0 var(--space-7);");

    const layoutSource = readFileSync(join(import.meta.dirname, "../../app/layout.tsx"), "utf8");
    expect(layoutSource.indexOf("<WalletButton />")).toBeLessThan(
      layoutSource.indexOf("<LanguageButton />"),
    );
    expect(layoutSource.indexOf("<LanguageButton />")).toBeLessThan(
      layoutSource.indexOf("<ThemeToggle />"),
    );
    expect(layoutSource).toContain('headerStyles["mobileMenuOnly"]');

    const siteSource = readFileSync(join(import.meta.dirname, "SiteMenu.tsx"), "utf8");
    expect(siteSource).toContain("OPEN_INTRO_EVENT");
    expect(siteSource).toContain("useSheetDrag");
    expect(siteSource).toContain("createPortal");
    expect(siteSource).toContain('styles["sheetCard"]');
    expect(siteSource).toContain('styles["cols1"]');
    expect(OPEN_INTRO_EVENT).toBe("pennysia:open-intro");
  });

  it("renders no announcement banner and hides topbar border at page top", () => {
    const read = (p: string) => readFileSync(join(import.meta.dirname, p), "utf8");
    const layoutSource = read("../../app/layout.tsx");
    expect(layoutSource).not.toContain("Announcement");
    expect(layoutSource).not.toContain("ANNOUNCE_COOKIE");
    expect(layoutSource).toContain("await connection()");
    expect(read("./AppHeader.module.css")).toContain("border-bottom: 1px solid var(--border);");
    expect(read("./AppHeader.module.css")).toContain("border-bottom-color: transparent;");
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

    // While a page sticky toolbar suppresses the header, scrolling up never reveals it.
    expect(
      nextHeaderHidden(true, {
        scrollY: 300,
        lastY: 340,
        accumDelta: 0,
        pinned: false,
        suppressed: true,
      }),
    ).toEqual({ hidden: true, accumDelta: 0 });
    expect(
      nextHeaderHidden(true, {
        scrollY: 120,
        lastY: 160,
        accumDelta: 0,
        pinned: false,
        suppressed: false,
      }),
    ).toEqual({ hidden: false, accumDelta: 0 });
  });

  it("enables top navbar scroll-hide across desktop and mobile while keeping footer nav mobile-only", () => {
    expect(HEADER_MOBILE_MEDIA).toBe("(max-width: 1024px)");
    const headerCss = readFileSync(join(import.meta.dirname, "AppHeader.module.css"), "utf8");
    const headerIdx = headerCss.indexOf("@media (max-width: 1024px)");
    expect(headerIdx).toBeGreaterThan(0);
    expect(headerCss.slice(0, headerIdx)).toContain(".headerHidden");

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
    const heroCss = read("../home/HeroSpotlight.module.css");
    expect(heroCss).toContain("top: calc(var(--header-stuck-h) + 16px);");
    expect(heroCss).toContain(
      "width: calc((100vw / var(--zoom)) - var(--sidebar-w) - 2 * var(--content-pad));",
    );
    expect(heroCss).toContain("padding: 0 var(--space-4);");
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

  it("renders IntroButton modal as a draggable mobile bottom sheet matching Sign-in and More modals", () => {
    const closedHtml = markup(<IntroButton />);
    expect(closedHtml).not.toContain('role="dialog"');
    expect(closedHtml).not.toContain("Welcome to Pennysia");

    const openHtml = markup(<IntroButton initialOpen />);
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain("Welcome to Pennysia");
    expect(openHtml).toContain('aria-label="Close"');
    expect(openHtml).not.toMatch(/ style\s*=/);

    const src = readFileSync(join(import.meta.dirname, "./IntroButton.tsx"), "utf8");
    expect(src).toContain("useSheetDrag");
    expect(src).toContain("createPortal");
    expect(src).toContain("usePresence");

    const css = readFileSync(join(import.meta.dirname, "./IntroButton.module.css"), "utf8");
    expect(css).toContain("@media (max-width: 760px)");
    expect(css).toContain("border-radius: 24px 24px 0 0;");
    expect(css).toContain('data-dragging="true"');
    expect(css).toContain("transform: translateY(var(--sheet-drag));");
  });
});
