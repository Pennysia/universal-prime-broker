import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import type { Raw } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";
import { rankMetric } from "@upb/core/rank";
import { describe, expect, it } from "vitest";
import { hopLabel, rankedOffers, tokenLookup, vsMarketWhy } from "../../lib/trade/offers";
import { decodeBook, decodeTokens } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { missingProviders, OfferTable } from "./OfferTable";

const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);
const TOKENS = tokenLookup(decodeTokens(TOKENS_EXAMPLE));
const noop = () => {};
const NOW = BOOK.createdAt;

function withOut(offer: Offer, id: string, out: bigint, fees: bigint | null): Offer {
  return {
    ...offer,
    id: `${offer.provider}:${id}`,
    out: { ...offer.out, raw: out as Raw },
    floor: { ...offer.floor, raw: ((out * 995n) / 1000n) as Raw },
    net: {
      ...offer.net,
      gross: out as Raw,
      fees: fees as Raw | null,
      net: fees === null ? null : ((out - fees) as Raw),
    },
  };
}

const [JUP, RAPTOR] = BOOK.offers as [Offer, Offer];

function render(book: QuoteBook, expandedId: string | null = null) {
  return markup(
    <OfferTable
      book={book}
      tokens={TOKENS}
      selectedId={null}
      expandedId={expandedId}
      now={NOW}
      onSelect={noop}
      onToggle={noop}
    />,
  );
}

/** Provider names in the order the rows render. */
function shownOrder(html: string): string[] {
  return Array.from(html.matchAll(/providerName[^>]*>([^<]+)<\/span>/g), (m) => m[1] ?? "");
}

describe("rankedOffers", () => {
  it("re-applies the one ranking, whatever order the book lists", () => {
    const book = {
      ...BOOK,
      offers: [withOut(RAPTOR, "a", 149_000_000n, 900n), withOut(JUP, "b", 149_500_000n, 900n)],
    };
    const ranked = rankedOffers(book);
    expect(ranked.rankedBy).toBe("net");
    expect(ranked.rows.map((r) => r.offer.provider)).toEqual(["jupiter", "raptor"]);
    for (const row of ranked.rows) expect(row.metric).toBe(rankMetric(row.offer, "net"));
  });
});

describe("OfferTable", () => {
  it("order shown = rank order, on the net it is ranked by", () => {
    const book = {
      ...BOOK,
      offers: [withOut(RAPTOR, "a", 149_000_000n, 2_000n), withOut(JUP, "b", 149_001_000n, 900n)],
    };
    const html = render(book);
    expect(shownOrder(html)).toEqual(["Jupiter", "Raptor"]);
    expect(html).toContain("/brand/sources/jupiter.png");
    expect(html).toContain("Best net");
    expect(html).toContain("You get (net)");
    expect(html).not.toContain("Ranked by gross");
    // The first row's "You get" is its net, 149.0001 USDC (149,001,000 − 900 raw).
    expect(html).toContain('value="149000100"');
  });

  it("ranks and labels by gross when some fee could not be priced", () => {
    const book = {
      ...BOOK,
      offers: [withOut(JUP, "a", 149_000_000n, 900n), withOut(RAPTOR, "b", 149_200_000n, null)],
    };
    const html = render(book);
    expect(shownOrder(html)).toEqual(["Raptor", "Jupiter"]);
    expect(html).not.toContain("Best net");
    expect(html).toContain("You get (gross)");
    expect(html).toContain("Ranked by gross");
    expect(html).toContain('value="149200000"');
    expect(html).toContain('title="A fee could not be priced"');
  });

  it("expands a row into gross, minimum, net, fee lines and hops", () => {
    const html = render(BOOK, JUP.id);
    for (const text of [
      "Gross",
      "Minimum",
      "Net",
      "Network fee",
      "Priority fee",
      "estimated",
      "Orca 100 %",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('aria-expanded="true"');
  });

  it("names providers without an offer", () => {
    expect(missingProviders(BOOK.outcomes)).toEqual(["Raydium no route", "0x needs key"]);
    expect(render(BOOK)).toContain("Raydium no route · 0x needs key");
  });

  it("shows the expiry countdown from the offer", () => {
    expect(render(BOOK)).toContain(">10 s<");
  });
});

describe("helpers", () => {
  it.each([
    [10_000, "Orca 100 %"],
    [6_000, "Orca 60 %"],
    [3_333, "Orca 33.33 %"],
    [5, "Orca 0.05 %"],
  ])("hopLabel %i", (share, label) => {
    expect(hopLabel("Orca", share)).toBe(label);
  });

  it("vsMarketWhy names every unknown", () => {
    expect(vsMarketWhy("no_reference", false)).toBe("No CoinGecko price for this pair");
    expect(vsMarketWhy("age_unknown", false)).toBe("Price age unknown");
    expect(vsMarketWhy(null, false)).toBe("Price older than 60 s");
    expect(vsMarketWhy(null, true)).toBeNull();
  });
});
