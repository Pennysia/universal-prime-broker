import { decode, encode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { SOL_MINT } from "@upb/core/fees";
import {
  type Mint,
  type Price,
  type PriceE18,
  raw,
  type TokenInfo,
  unixMs,
} from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import type { Observed } from "@upb/core/model/observed";
import type { ProviderId, ProviderOutcome, QuoteRequest } from "@upb/core/model/offer";
import { rankMetric, vsBestCentiBps } from "@upb/core/rank";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import type { ProviderQuote } from "@upb/sources/types";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildBook, offerOf } from "./book";
import { quoteFees } from "./fees";
import type { MarketReference } from "./reference";

const NOW = unixMs(Date.UTC(2026, 11, 10, 12));
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const PAIR = {
  sell: reviewedToken(SOL_MINT) as TokenInfo,
  buy: reviewedToken(USDC) as TokenInfo,
};
const REQUEST: QuoteRequest = {
  sell: SOL_MINT,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};
const PROVIDERS: ProviderId[] = ["jupiter", "raptor", "raydium", "zerox"];

function usd(mint: Mint, cents: bigint): Observed<Price> {
  return {
    value: { value: (cents * 10n ** 16n) as PriceE18, base: mint, quote: "usd" },
    source: { id: "coingecko", endpoint: "simple token price" },
    observedAt: unixMs(NOW - 5_000),
    fetchedAt: NOW,
  };
}

function market(solCents: bigint | null): MarketReference {
  const sol = solCents === null ? null : usd(SOL_MINT, solCents);
  const usdc = usd(USDC, 100n);
  return {
    reference: {
      sell: sol,
      buy: usdc,
      marketOut: solCents === null ? null : raw(solCents * 10_000n),
    },
    usd: new Map([
      [SOL_MINT, sol],
      [USDC, usdc],
    ]),
  };
}

function quote(
  provider: ProviderId,
  out: bigint,
  patch: Partial<ProviderQuote> = {},
): ProviderQuote {
  return {
    provider,
    out: raw(out),
    providerMin: raw((out * 995n) / 1000n),
    route: [{ venue: "Pool", inMint: SOL_MINT, outMint: USDC, shareBps: 10_000 }],
    fees: [],
    providerImpactPct: null,
    quotedAt: unixMs(NOW - 300),
    expiresAt: null,
    routeHash: `${provider}r`,
    payload: { raw: "never sent" },
    ...patch,
  };
}

const OUR_FEES = quoteFees({
  buy: PAIR.buy,
  senderOn: true,
  sample: null,
  rent: { "spl-token": null, "token-2022": null },
  now: NOW,
});
const ok = (provider: ProviderId): ProviderOutcome => ({ provider, status: "ok", ms: 300 });

function book(quotes: ProviderQuote[], solCents: bigint | null = 15_000n) {
  return buildBook({
    quoteId: "q_0123456789abcdef",
    request: REQUEST,
    pair: PAIR,
    ourFees: OUR_FEES,
    market: market(solCents),
    now: NOW,
    quotes,
    outcomes: quotes.map((q) => ok(q.provider)),
  });
}

describe("offerOf", () => {
  it("builds the floor, fees, net and vs market from one quote", () => {
    const offer = offerOf(quote("jupiter", 149_250_000n), {
      request: REQUEST,
      pair: PAIR,
      ourFees: OUR_FEES,
      market: market(15_000n),
      now: NOW,
    });
    expect(offer.id).toBe("jupiter:jupiterr");
    expect(offer.floor).toEqual({ raw: 148_503_750n, enforcedBy: "lighthouse" });
    // base 5,000 + priority 600 + tip 5,000 lamports = 10,600 lamports at $150 = 1,590 USDC raw.
    expect(offer.net).toMatchObject({ gross: 149_250_000n, fees: 1_590n, net: 149_248_410n });
    expect(offer.vsMarket).toEqual({ costCentiBps: 5_000n, reason: null, gateKnown: true });
    expect(offer.expiresAt).toBe(NOW - 300 + 10_000);
    expect(offer.sell).toEqual({ mint: SOL_MINT, raw: 1_000_000_000n });
  });

  it("keeps the provider's shorter expiry and its disclosed fees", () => {
    const fee: FeeLine = {
      kind: "third_party",
      amount: { mint: USDC, raw: raw(1_000n) },
      basis: "reported",
      payer: "wallet",
      recoverable: false,
      to: "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE",
    };
    const offer = offerOf(
      quote("raptor", 2_000_000n, { expiresAt: unixMs(NOW + 2_000), fees: [fee] }),
      {
        request: REQUEST,
        pair: PAIR,
        ourFees: [],
        market: market(15_000n),
        now: NOW,
      },
    );
    expect(offer.expiresAt).toBe(NOW + 2_000);
    expect(offer.fees).toEqual([fee]);
    expect(offer.net.fees).toBe(1_000n);
  });
});

describe("buildBook", () => {
  it("ranks by net, keeps provider quotes server-side, and encodes without payloads", () => {
    const built = book([quote("jupiter", 149_000_000n), quote("raptor", 149_250_000n)]);
    if (built.book === null) throw new Error("expected a book");
    expect(built.book.rankedBy).toBe("net");
    expect(built.book.offers.map((o) => o.provider)).toEqual(["raptor", "jupiter"]);
    expect(built.book.expiresAt).toBe(NOW - 300 + 10_000);
    expect([...built.quotes.keys()]).toEqual(["jupiter:jupiterr", "raptor:raptorr"]);
    const text = encode(QuoteBookSchema, built.book);
    expect(text).not.toContain("never sent");
    expect(decode(QuoteBookSchema, text).ok).toBe(true);
  });

  it("ranks by gross when a fee cannot be priced, and says so", () => {
    const built = book([quote("jupiter", 149_000_000n), quote("raptor", 149_250_000n)], null);
    expect(built.book?.rankedBy).toBe("gross");
    expect(built.book?.offers.every((o) => o.net.net === null)).toBe(true);
    expect(built.book?.offers[0]?.vsMarket.reason).toBe("no_reference");
  });

  it("drops an offer the wire refuses and marks its provider invalid_response", () => {
    const built = book([
      quote("jupiter", 149_000_000n, {
        route: [{ venue: "x".repeat(65), inMint: SOL_MINT, outMint: USDC, shareBps: 1 }],
      }),
      quote("raptor", 149_250_000n),
    ]);
    expect(built.book?.offers.map((o) => o.provider)).toEqual(["raptor"]);
    expect(built.outcomes).toEqual([
      { provider: "jupiter", status: "invalid_response", ms: 300 },
      ok("raptor"),
    ]);
  });

  it("has no book when no offer survives", () => {
    const expired = quote("jupiter", 1n, { quotedAt: unixMs(NOW - 10_000) });
    expect(book([expired]).book).toBeNull();
    expect(book([]).book).toBeNull();
  });

  it("invariant: the displayed metric is the ranking metric, best first", () => {
    const arbQuote = fc.record({
      provider: fc.constantFrom(...PROVIDERS),
      out: fc.bigInt({ min: 1n, max: 10n ** 12n }),
      thirdParty: fc.option(fc.bigInt({ min: 1n, max: 10n ** 9n }), { nil: null }),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(arbQuote, { selector: (q) => q.provider, minLength: 1, maxLength: 4 }),
        fc.option(fc.bigInt({ min: 1n, max: 100_000_00n }), { nil: null }),
        (items, solCents) => {
          const quotes = items.map((item) =>
            quote(item.provider, item.out, {
              fees:
                item.thirdParty === null
                  ? []
                  : [
                      {
                        kind: "third_party",
                        amount: { mint: SOL_MINT, raw: raw(item.thirdParty) },
                        basis: "reported",
                        payer: "wallet",
                        recoverable: false,
                        to: "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE",
                      },
                    ],
            }),
          );
          const built = book(quotes, solCents).book;
          if (built === null) throw new Error("expected a book");
          const { offers, rankedBy } = built;
          expect(rankedBy === "net").toBe(offers.every((o) => o.net.net !== null));
          const best = offers[0];
          if (best === undefined) throw new Error("expected an offer");
          let previous: bigint | null = null;
          for (const offer of offers) {
            const metric = rankMetric(offer, rankedBy);
            if (rankedBy === "gross") expect(metric).toBe(offer.out.raw);
            if (metric !== null && previous !== null) expect(metric <= previous).toBe(true);
            if (metric !== null) previous = metric;
            expect(offer.floor.raw <= offer.out.raw).toBe(true);
            if (offer.net.net !== null && offer.net.fees !== null) {
              expect(offer.net.net).toBe(offer.net.gross - offer.net.fees);
            }
            const behind = vsBestCentiBps(offer, best, rankedBy);
            if (behind !== null) expect(behind >= 0n).toBe(true);
          }
          expect(vsBestCentiBps(best, best, rankedBy) ?? 0n).toBe(0n);
        },
      ),
    );
  });
});
