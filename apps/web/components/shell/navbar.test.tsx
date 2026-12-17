import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { AppHeader } from "./AppHeader";
import { HeaderMarketStats } from "./HeaderMarketStats";
import { PrimaryNav } from "./PrimaryNav";
import { PublicChrome } from "./PublicChrome";
import { nextStatsVisible, STATS_HIDE_Y, STATS_SHOW_Y } from "./useHeaderScroll";
import { wrapTickerOffset } from "./useTickerScroll";

const readShell = (rel: string) => readFileSync(join(import.meta.dirname, rel), "utf8");

describe("Navbar stats, primary/bottom navigation, and dropdown positioning", () => {
  it("renders HeaderMarketStats as a single-row ticker with inverted light/dark theme tokens", () => {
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
      expect(html.indexOf(orderedLabels[i - 1] ?? "")).toBeLessThan(
        html.indexOf(orderedLabels[i] ?? ""),
      );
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
    for (const absent of ["DeFi Cap", "DeFi 24h Vol", "Dominance", "53.1%"]) {
      expect(html).not.toContain(absent);
    }
    expect(html).not.toContain("_divItem");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("listClone");
    expect(html).not.toMatch(/ style\s*=/);
    expect(markup(<HeaderMarketStats initialData={null} />)).toBe("");

    const statsCss = readShell("./HeaderMarketStats.module.css");
    expect(statsCss).toContain("background: var(--bg);");
    expect(statsCss).toContain("overflow: hidden;");
    expect(statsCss).toContain("touch-action: pan-y;");
    expect(statsCss).toContain("will-change: transform;");
    expect(statsCss).not.toContain("linear-gradient(180deg");
    expect(wrapTickerOffset(120, 500)).toBe(120);
    expect(wrapTickerOffset(520, 500)).toBe(20);
    expect(wrapTickerOffset(-30, 500)).toBe(470);
    expect(wrapTickerOffset(100, 0)).toBe(0);
    // Regression guard: pointer capture must only engage after horizontal drag threshold so clicks on <Link> fire.
    const tickerSrc = readShell("./useTickerScroll.ts");
    const downBlock = tickerSrc.slice(
      tickerSrc.indexOf("const onPointerDown"),
      tickerSrc.indexOf("const onPointerMove"),
    );
    expect(downBlock).not.toContain("setPointerCapture");
    expect(tickerSrc).toContain("onDragStart");
    expect(tickerSrc).toContain(":focus-visible");
    expect(tickerSrc).toContain("isPointInside");
  });

  it("renders PrimaryNav desktop header (Explore, Trade, More) and 5-tab mobile footer (Home, Explore, Trade, More, Profile)", () => {
    const headerHtml = markup(<PrimaryNav pathname="/" />);
    expect(headerHtml.indexOf(">Explore<")).toBeLessThan(headerHtml.indexOf(">Trade<"));
    expect(headerHtml.indexOf(">Trade<")).toBeLessThan(headerHtml.indexOf(">More<"));
    expect(headerHtml).toContain('href="/explore"');
    expect(headerHtml).toContain('href="/t/SOL"');
    expect(headerHtml).not.toContain(">Category<");
    expect(headerHtml).not.toContain(">Discover<");
    expect(headerHtml).not.toContain(">Home<");
    expect(headerHtml).not.toContain(">Profile<");
    expect(headerHtml).not.toContain(">Market<");
    expect(headerHtml).not.toContain(">News<");
    expect(headerHtml).not.toContain("navIcon");
    // Only the More dropdown chevron renders an SVG on desktop.
    expect((headerHtml.match(/<svg /g) ?? []).length).toBe(1);
    expect(headerHtml).not.toMatch(/ style\s*=/);

    const tokenDesktopHtml = markup(<PrimaryNav pathname="/t/JUP" />);
    expect(tokenDesktopHtml).toContain('href="/t/SOL"');
    expect(tokenDesktopHtml).toContain('aria-current="page"');
    expect(tokenDesktopHtml).toContain("linkOn");

    const tokenBottomHtml = markup(<PrimaryNav pathname="/t/JUP" variant="bottom" />);
    expect(tokenBottomHtml).toContain('aria-current="page"');
    expect(tokenBottomHtml).toContain("linkOn");

    const moreHtml = markup(<PrimaryNav pathname="/perps" initialOpenMenu="more" />);
    for (const s of [
      'aria-label="More"',
      'href="/perps"',
      "Perps Analytics",
      'href="/compare"',
      'href="/faq"',
      "Research &amp; Info",
    ]) {
      expect(moreHtml).toContain(s);
    }
    expect(moreHtml).not.toContain('href="/markets"');
    expect(moreHtml).not.toContain('href="/screener"');
    expect(moreHtml).not.toContain('href="/swap"');
    expect(moreHtml).not.toContain('href="/explore?tab=rankings"');
    expect(moreHtml).not.toContain('href="/explore?tab=providers"');
    expect(moreHtml).toContain("linkOn");

    const mobileHtml = markup(<PrimaryNav pathname="/explore" variant="bottom" />);
    for (const s of [
      'aria-label="Mobile navigation"',
      ">Home<",
      ">Explore<",
      'href="/explore"',
      ">Trade<",
      'href="/t/SOL"',
      ">More<",
      ">Profile<",
    ]) {
      expect(mobileHtml).toContain(s);
    }
    expect(mobileHtml.indexOf(">Explore<")).toBeLessThan(mobileHtml.indexOf(">Trade<"));
    expect(mobileHtml.indexOf(">Trade<")).toBeLessThan(mobileHtml.indexOf(">More<"));
    expect(mobileHtml).not.toContain(">Category<");
    expect(mobileHtml).not.toContain(">Discover<");
    expect(mobileHtml).not.toContain(">Market<");
    expect(mobileHtml).not.toContain(">News<");
    // Signed-out Profile opens Sign-In modal (button, not /portfolio link).
    expect(mobileHtml).not.toContain('href="/portfolio"');
    expect((mobileHtml.match(/navIcon/g) ?? []).length).toBe(5);
    expect(mobileHtml).not.toMatch(/ style\s*=/);

    const mobileMoreHtml = markup(
      <PrimaryNav pathname="/perps" variant="bottom" initialOpenMenu="more" />,
    );
    expect(mobileMoreHtml).toContain("sheetCard");
    expect(mobileMoreHtml).toContain("cols1");
    expect(mobileMoreHtml).toContain("sheetHandle");
    expect(mobileMoreHtml).toContain('role="dialog"');
    expect(mobileMoreHtml).not.toContain('href="/markets"');
    expect(mobileMoreHtml).not.toContain('href="/screener"');
    expect(mobileMoreHtml).toContain('href="/faq"');
    expect(mobileMoreHtml).toContain("linkOn");

    const exploreActiveHtml = markup(<PrimaryNav pathname="/explore" />);
    expect(exploreActiveHtml).toContain('aria-current="page"');
    expect(exploreActiveHtml).toContain("linkOn");
    expect(markup(<PrimaryNav pathname="/category/stablecoin" />)).toContain('aria-current="page"');
    expect(markup(<PrimaryNav pathname="/new-tokens" />)).toContain('aria-current="page"');
    expect(markup(<PrimaryNav pathname="/t/SOL" />)).toContain(">Explore<");

    const sidebarHtml = markup(
      <PrimaryNav pathname="/explore" variant="sidebar" initialOpenMenu="more" />,
    );
    for (const s of [
      "navSidebar",
      "sideItem",
      'href="/"',
      ">Home<",
      'href="/explore"',
      ">Explore<",
      'href="/t/SOL"',
      ">Trade<",
      ">More<",
      "menuSidebar",
      'href="/perps"',
      'href="/compare"',
      'href="/faq"',
      'width="26"',
    ]) {
      expect(sidebarHtml).toContain(s);
    }
    expect(sidebarHtml.indexOf(">Home<")).toBeLessThan(sidebarHtml.indexOf(">Explore<"));
    expect(sidebarHtml.indexOf(">Explore<")).toBeLessThan(sidebarHtml.indexOf(">Trade<"));
    expect(sidebarHtml.indexOf(">Trade<")).toBeLessThan(sidebarHtml.indexOf(">More<"));
    expect(sidebarHtml).not.toContain("m6 9 6 6 6-6");
    expect((sidebarHtml.match(/navIcon/g) ?? []).length).toBe(4);
    expect(sidebarHtml).not.toMatch(/ style\s*=/);

    const layoutSrc = readShell("../../app/layout.tsx");
    expect(layoutSrc).toContain('sidebar={<PrimaryNav variant="sidebar" />}');
    expect(layoutSrc).toContain("stats={<HeaderMarketStats />}");
    expect(layoutSrc).not.toContain("primaryNav={<PrimaryNav");
    const chromeCss = readShell("./PublicChrome.module.css");
    expect(chromeCss).toContain("width: var(--sidebar-w);");
    expect(chromeCss).not.toContain("border-right");
    const statsCss = readShell("./HeaderMarketStats.module.css");
    expect(statsCss).toContain("backdrop-filter: blur(4px);");

    const homeChrome = markup(
      <PublicChrome
        pathname="/"
        header={<header />}
        stats={<span>Live Ticker</span>}
        sidebar={<nav />}
        footer={<footer />}
      >
        <main />
      </PublicChrome>,
    );
    expect(homeChrome).toContain("Live Ticker");
    expect(homeChrome).not.toContain("contentCompact");
    const exploreChrome = markup(
      <PublicChrome
        pathname="/explore"
        header={<header />}
        stats={<span>Live Ticker</span>}
        sidebar={<nav />}
        footer={<footer />}
      >
        <main />
      </PublicChrome>,
    );
    expect(exploreChrome).not.toContain("Live Ticker");
    expect(exploreChrome).toContain("contentCompact");
  });

  it("hides topbar border-bottom at page top, prevents overscroll bounce, and anchors dropdowns to live height tokens", () => {
    const headerHtml = markup(
      <AppHeader stats={<span>Stats</span>} primaryNav={<PrimaryNav pathname="/" />} />,
    );
    expect(headerHtml).toContain('data-at-top="true"');
    // Moving stats ticker sits directly underneath <header> + mobile fixed-header spacer in normal flow.
    expect(headerHtml).toContain("headerSpacer");
    expect(headerHtml.indexOf("</header>")).toBeLessThan(headerHtml.indexOf("headerSpacer"));
    expect(headerHtml.indexOf("headerSpacer")).toBeLessThan(headerHtml.indexOf("Stats"));

    const globalsCss = readShell("../../app/globals.css");
    expect(globalsCss).toContain("overflow-x: clip;");
    expect(globalsCss).toContain("overscroll-behavior-y: none;");
    expect(globalsCss).not.toMatch(/html,\s*body\s*\{[^}]*overflow-x:\s*clip;/);
    const headerCss = readShell("./AppHeader.module.css");
    expect(headerCss).toContain("--header-active-h: var(--header-stuck-h);");
    expect(headerCss).toContain("overflow-anchor: none;");
    const mobileHeaderCss = headerCss.slice(headerCss.indexOf("@media (max-width: 1024px)"));
    expect(mobileHeaderCss).toContain("position: fixed;");
    expect(mobileHeaderCss).toContain("height: var(--header-stuck-h);");
    expect(headerCss).toContain("border-bottom: 1px solid var(--border);");
    expect(headerCss).toContain("border-bottom-color: transparent;");
    expect(headerCss).toContain(
      "grid-template-columns: minmax(0, 1fr) clamp(350px, 38vw, 580px) minmax(0, 1fr);",
    );
    expect(headerCss).not.toContain("grid-template-rows: 0fr;");

    expect(headerCss).toContain(".desktopOnly");
    expect(readShell("./PrimaryNav.module.css")).toContain(
      "grid-template-columns: repeat(5, minmax(0, 1fr));",
    );
    expect(readShell("../../styles/tokens.css")).toContain("--bottomnav-h: 67px;");
    expect(readShell("../../styles/tokens.css")).toContain("--topbar-h: 58px;");
    expect(readShell("../../styles/tokens.css")).toContain(
      "--header-stuck-h: calc(var(--topbar-h) + 1px);",
    );
    expect(readShell("./PrimaryNav.module.css")).toContain("height: 52px;");
    expect(readShell("../wallet/Wallet.module.css")).toContain("height: 38px;");
    const bottomNavHtml = markup(<PrimaryNav pathname="/" variant="bottom" />);
    expect(bottomNavHtml).toContain('width="22"');
    expect(bottomNavHtml).not.toContain("m6 9 6 6 6-6");
    expect(readShell("./PrimaryNav.module.css")).toContain("gap: 24px;");
    expect(readShell("./PrimaryNav.module.css")).toContain("top: calc(100% + 14px);");
    expect(readShell("./PrimaryNav.module.css")).toContain(
      "bottom: calc(var(--bottomnav-h) + 8px + env(safe-area-inset-bottom));",
    );
    const menuCss = readShell("./Menu.module.css");
    expect(menuCss).toContain("top: calc(var(--header-active-h, var(--header-h)) - 1px);");
    expect(menuCss).toContain(".menuMore {\n  top: calc(100% + 14px);\n  left: -12px;");
    expect(menuCss).toContain(
      "bottom: calc(var(--bottomnav-h) + 8px + env(safe-area-inset-bottom));",
    );
    expect(readShell("./WatchlistButton.module.css")).toContain(
      "top: calc(var(--header-active-h, var(--header-h)) - 1px);",
    );
    expect(readShell("./search/Search.module.css")).toContain("top: calc(100% + 12px);");
    expect(readShell("./search/Search.module.css")).toContain("transform: translateX(-50%);");
    expect(readShell("../wallet/Wallet.module.css")).toContain("top: calc(100% + 14px);");
    const popoverSrc = readShell("../../lib/trade/use-popover.ts");
    expect(popoverSrc).toContain("if (hover && hoveredRef.current) return;");
    expect(popoverSrc).toContain("onPointerEnter");
    expect(popoverSrc).toContain("onPointerLeave");
  });
});
