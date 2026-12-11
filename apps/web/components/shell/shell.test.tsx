import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { describe, expect, it } from "vitest";
import { markup, structure } from "../../lib/ui/testing";
import { AppHeader } from "./AppHeader";
import { CategoryBar } from "./CategoryBar";
import { Footer, footerLines } from "./Footer";
import { isCurrent, NavLinks } from "./NavLinks";
import { ThemeToggle } from "./ThemeToggle";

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
  it("renders Discover, Type, and Watchlist groups without unbookmarked tokens or app-page links", () => {
    const html = markup(<CategoryBar pathname="/" />);
    for (const href of [
      'href="/"',
      'href="/category/trending"',
      'href="/new-tokens"',
      'href="/category/tokens"',
      'href="/category/stablecoins"',
      'href="/category/memes"',
      'href="/category/lsts"',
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
    expect(html).toContain('aria-current="page"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("includes Home, Swap, Perps, Fill Report, Compare, and Providers in BrandMenu Explore column", () => {
    const brandSource = readFileSync(join(import.meta.dirname, "BrandMenu.tsx"), "utf8");
    for (const href of [
      'href="/"',
      'href="/swap"',
      'href="/perps"',
      'href="/report"',
      'href="/compare"',
      'href="/providers"',
    ]) {
      expect(brandSource).toContain(href);
    }
    expect(brandSource).toContain("Help and community");
  });

  it("renders no announcement banner above the navbar in RootLayout", () => {
    const layoutSource = readFileSync(join(import.meta.dirname, "../../app/layout.tsx"), "utf8");
    expect(layoutSource).not.toContain("Announcement");
    expect(layoutSource).not.toContain("ANNOUNCE_COOKIE");
    expect(layoutSource).toContain("await connection()");
  });
});
