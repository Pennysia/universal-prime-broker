import { encode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { SOL_MINT } from "@upb/core/fees";
import { type Mint, raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";
import type { ProviderQuote } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { BOOK_TTL_MS, bookTtl, createQuoteCache, type QuoteEntry } from "./cache";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const PAYLOAD = "PROVIDER-PAYLOAD-SERVER-ONLY";

function entry(now: UnixMs, expiresInMs: number, quoteId = "q_0123456789abcdef"): QuoteEntry {
  const expiresAt = unixMs(now + expiresInMs);
  const offer: Offer = {
    id: "jupiter:r1",
    provider: "jupiter",
    sell: { mint: SOL_MINT, raw: raw(1_000_000_000n) },
    out: { mint: USDC, raw: raw(150_000_000n) },
    floor: { raw: raw(149_250_000n), enforcedBy: "lighthouse" },
    fees: [],
    net: { gross: raw(150_000_000n), fees: raw(0n), net: raw(150_000_000n), conversion: [] },
    vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    route: { hops: [] },
    providerImpactPct: null,
    quotedAt: now,
    expiresAt,
  };
  const book: QuoteBook = {
    quoteId,
    request: {
      sell: SOL_MINT,
      buy: USDC,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: null,
    },
    createdAt: now,
    expiresAt,
    rankedBy: "net",
    offers: [offer],
    outcomes: [{ provider: "jupiter", status: "ok", ms: 10 }],
    reference: { sell: null, buy: null, marketOut: null },
  };
  const quote = { provider: "jupiter", payload: { secret: PAYLOAD } } as unknown as ProviderQuote;
  return { book, quotes: new Map([[offer.id, quote]]) };
}

describe("bookTtl", () => {
  it("is min(4 s, expiry − 1 s − now)", () => {
    const now = unixMs(1_000_000);
    expect(bookTtl(entry(now, 10_000).book, now)).toBe(BOOK_TTL_MS);
    expect(bookTtl(entry(now, 3_000).book, now)).toBe(2_000);
    expect(bookTtl(entry(now, 1_000).book, now)).toBe(0);
  });
});

describe("createQuoteCache", () => {
  it("shares one load between equal requests while it runs", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    let release: (e: QuoteEntry) => void = () => undefined;
    const load = () => {
      loads++;
      return new Promise<QuoteEntry>((resolve) => {
        release = resolve;
      });
    };
    const a = cache.get("k", load);
    const b = cache.get("k", load);
    release(entry(clock.now(), 10_000));
    expect(await a).toBe(await b);
    expect(loads).toBe(1);
  });

  it("reuses a resolved book for 4 s, then loads again", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    const load = async () => {
      loads++;
      return entry(clock.now(), 10_000, `q_${String(loads).padStart(16, "0")}`);
    };
    const first = await cache.get("k", load);
    clock.advance(BOOK_TTL_MS - 1);
    expect(await cache.get("k", load)).toBe(first);
    clock.advance(1);
    expect(await cache.get("k", load)).not.toBe(first);
    expect(loads).toBe(2);
  });

  it("keeps a book that expires soon only until 1 s before its expiry", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    const load = async () => {
      loads++;
      return entry(clock.now(), 2_500);
    };
    await cache.get("k", load);
    clock.advance(1_499);
    await cache.get("k", load);
    expect(loads).toBe(1);
    clock.advance(1);
    await cache.get("k", load);
    expect(loads).toBe(2);
  });

  it("never caches a failure, thrown at once or later", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    await expect(
      cache.get("k", () => {
        throw new Error("sync");
      }),
    ).rejects.toThrow("sync");
    await expect(
      cache.get("k", async () => Promise.reject(new Error("no_offers"))),
    ).rejects.toThrow("no_offers");
    expect(cache.size().flights).toBe(0);
    const ok = await cache.get("k", async () => entry(clock.now(), 10_000));
    expect(ok.book.offers).toHaveLength(1);
  });

  it("loads the quoted offer by id until it expires", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    const e = await cache.get("k", async () => entry(clock.now(), 10_000));
    const quoted = cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", clock.now());
    expect(quoted?.offer.id).toBe("jupiter:r1");
    expect(quoted?.request).toBe(e.book.request);
    expect(quoted?.book).toEqual({
      quoteId: e.book.quoteId,
      reference: e.book.reference,
      createdAt: e.book.createdAt,
    });
    expect(cache.loadQuotedOffer(e.book.quoteId, "raptor:r2", clock.now())).toBeNull();
    expect(cache.loadQuotedOffer("q_ffffffffffffffff", "jupiter:r1", clock.now())).toBeNull();
    expect(
      cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", unixMs(clock.now() + 9_999)),
    ).not.toBeNull();
    expect(
      cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", unixMs(clock.now() + 10_000)),
    ).toBeNull();
  });

  it("keeps provider payloads server-side: the encoded book has no field for them", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    const e = await cache.get("k", async () => entry(clock.now(), 10_000));
    const quoted = cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", clock.now());
    expect(JSON.stringify(quoted?.providerQuote.payload)).toContain(PAYLOAD);
    const sent = encode(QuoteBookSchema, e.book);
    expect(sent).not.toContain(PAYLOAD);
    expect(sent).not.toContain("payload");
    // Even an offer with a payload smuggled onto it loses it in the encoder.
    const offer = { ...(e.book.offers[0] as Offer), payload: PAYLOAD };
    const smuggled: QuoteBook = { ...e.book, offers: [offer] };
    expect(encode(QuoteBookSchema, smuggled)).not.toContain(PAYLOAD);
  });

  it("stays bounded and drops expired quotes", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 3 });
    for (let i = 0; i < 5; i++) {
      await cache.get(`k${i}`, async () =>
        entry(clock.now(), 10_000, `q_${String(i).padStart(16, "0")}`),
      );
    }
    expect(cache.size()).toEqual({ flights: 3, quotes: 3 });
    clock.advance(10_000);
    await cache.get("late", async () => entry(clock.now(), 10_000, "q_late000000000000"));
    expect(cache.size()).toEqual({ flights: 1, quotes: 1 });
  });
});
