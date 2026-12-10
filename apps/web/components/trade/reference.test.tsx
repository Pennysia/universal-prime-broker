import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import type { AttributionLine } from "@upb/core/contract/meta";
import type { SourceId } from "@upb/core/model/observed";
import type { QuoteBook } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { tokenLookup } from "../../lib/trade/offers";
import { referenceSources, tradeAttribution } from "../../lib/trade/reference";
import { decodeBook, decodeTokens } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { ReferenceLine } from "./ReferenceLine";

const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);
const TOKENS = tokenLookup(decodeTokens(TOKENS_EXAMPLE));

const FOOTER: AttributionLine = {
  text: "Powered by CoinGecko API",
  href: "https://www.coingecko.com/en/api/",
  where: "footer",
};
const KEYLESS: AttributionLine[] = [
  { text: "Price data by CoinGecko", href: "https://www.coingecko.com", where: "trade" },
  { text: "Source: GeckoTerminal", href: "https://www.geckoterminal.com", where: "trade" },
  {
    text: "On-chain data provided by GeckoTerminal",
    href: "https://www.geckoterminal.com",
    where: "report",
  },
  FOOTER,
];
const ANALYST: AttributionLine[] = [
  { text: "Data provided by CoinGecko", href: "https://www.coingecko.com/en/api", where: "trade" },
  { text: "Data provided by CoinGecko", href: "https://www.coingecko.com/en/api", where: "report" },
  FOOTER,
];

const texts = (lines: AttributionLine[]) => lines.map((line) => line.text);

/** The book with the buy leg's price from GeckoTerminal (a DEX-only token's fallback). */
function terminalBuy(observedAt: number | null): QuoteBook {
  const buy = BOOK.reference.buy;
  if (buy === null) throw new Error("example has a buy price");
  return {
    ...BOOK,
    reference: {
      ...BOOK.reference,
      buy: {
        ...buy,
        source: { id: "geckoterminal", endpoint: "GT simple token price" },
        observedAt: observedAt as never,
      },
    },
  };
}

describe("tradeAttribution", () => {
  it.each<[string, AttributionLine[], SourceId[], string[]]>([
    ["CoinGecko price, keyless", KEYLESS, ["coingecko"], ["Price data by CoinGecko"]],
    ["fallback price, keyless", KEYLESS, ["geckoterminal"], ["Source: GeckoTerminal"]],
    [
      "both, keyless",
      KEYLESS,
      ["coingecko", "geckoterminal"],
      ["Price data by CoinGecko", "Source: GeckoTerminal"],
    ],
    ["fallback price, Analyst", ANALYST, ["geckoterminal"], ["Data provided by CoinGecko"]],
    ["both, Analyst", ANALYST, ["coingecko", "geckoterminal"], ["Data provided by CoinGecko"]],
    ["nothing on screen", KEYLESS, [], []],
  ])("%s", (_, lines, sources, expected) => {
    expect(texts(tradeAttribution(lines, sources))).toEqual(expected);
  });

  it("shows no line before meta answers (the wording depends on the plan)", () => {
    expect(tradeAttribution(null, ["coingecko"])).toEqual([]);
  });

  it("never takes a report or footer line", () => {
    expect(tradeAttribution([FOOTER, ...KEYLESS.slice(2)], ["coingecko"])).toEqual([]);
  });
});

describe("ReferenceLine", () => {
  it("shows market out, each leg's price, source and age at quote, and its attribution", () => {
    const html = markup(<ReferenceLine book={BOOK} tokens={TOKENS} attribution={KEYLESS} />);
    expect(html).toContain('value="150000000"');
    expect(html).toContain("$150");
    expect(html).toContain("CoinGecko · <span");
    expect(html).toContain(">40 s<");
    expect(html).toContain(">30 s<");
    expect(html).toContain("Price data by CoinGecko");
    expect(html).not.toContain("GeckoTerminal");
  });

  it("credits GeckoTerminal for a fallback price and shows an unknown age as —", () => {
    const book = terminalBuy(null);
    expect(referenceSources(book.reference)).toEqual(["coingecko", "geckoterminal"]);
    const html = markup(<ReferenceLine book={book} tokens={TOKENS} attribution={KEYLESS} />);
    expect(html).toContain("GeckoTerminal · ");
    expect(html).toContain('title="The source gives no time"');
    expect(html).toContain("Source: GeckoTerminal");
  });

  it("an unknown price is — with its reason, never 0", () => {
    const book = { ...BOOK, reference: { sell: null, buy: BOOK.reference.buy, marketOut: null } };
    const html = markup(<ReferenceLine book={book} tokens={TOKENS} attribution={KEYLESS} />);
    expect(html).toContain('title="No CoinGecko price for this token"');
    expect(html).toContain('title="No market price for this pair"');
  });
});
