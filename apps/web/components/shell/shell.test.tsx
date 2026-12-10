import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { describe, expect, it } from "vitest";
import { structure } from "../../lib/ui/testing";
import { AppHeader } from "./AppHeader";
import { Footer, footerLines } from "./Footer";
import { isCurrent, NavLinks } from "./NavLinks";

function constructedMeta(): MetaView {
  const decoded = decode(MetaViewSchema, JSON.stringify(META_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

describe("Footer", () => {
  it("renders only the footer lines from meta, linked, opening a new tab safely", () => {
    const html = structure(<Footer lines={constructedMeta().attribution} />);
    expect(html).toBe(
      '<footer><div><a href="https://www.coingecko.com/en/api/" target="_blank" rel="noopener noreferrer">Powered by CoinGecko API</a></div></footer>',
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
  it("renders the wordmark, the navigation and the actions slot", () => {
    const html = structure(
      <AppHeader
        nav={<NavLinks pathname="/" />}
        actions={<button type="button">Connect</button>}
      />,
    );
    expect(html).toContain('<a href="/">Universal Prime Broker</a>');
    expect(html).toContain('<a aria-current="page" href="/">Trade</a>');
    expect(html).toContain('<button type="button">Connect</button>');
  });
});
