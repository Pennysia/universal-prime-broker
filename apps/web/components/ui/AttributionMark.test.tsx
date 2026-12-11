import { describe, expect, it } from "vitest";
import { structure } from "../../lib/ui/testing";
import { AttributionMark, markFor } from "./AttributionMark";

describe("attribution marks", () => {
  it.each([
    ["https://www.coingecko.com/en/api/", "/brand/coingecko-api.svg", "Data powered by"],
    ["https://www.coingecko.com", "/brand/coingecko.svg", "Price data provided by"],
    ["https://www.geckoterminal.com", "/brand/geckoterminal.svg", "On-chain data provided by"],
  ])("%s shows %s with its lead text", (href, src, lead) => {
    expect(markFor(href)).toMatchObject({ src, lead });
  });

  it("keeps the plain text link for anything else", () => {
    expect(markFor("https://example.com")).toBeNull();
    expect(markFor(null)).toBeNull();
    const html = structure(
      <AttributionMark line={{ text: "Other", href: "https://example.com", where: "footer" }} />,
    );
    expect(html).toContain(">Other</a>");
    expect(html).not.toContain("<img");
  });

  it("links the logo and keeps the line's own words as its title", () => {
    const html = structure(
      <AttributionMark
        line={{
          text: "Source: GeckoTerminal",
          href: "https://www.geckoterminal.com",
          where: "trade",
        }}
      />,
    );
    expect(html).toContain('href="https://www.geckoterminal.com"');
    expect(html).toContain('title="Source: GeckoTerminal"');
    expect(html).toContain('alt="GeckoTerminal"');
  });
});
