import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import type { Raw } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { RESUME_MS, resumeFrom, resumeOn } from "./resume";
import { decodeBook } from "./testing";

const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);
const [TOP, SECOND] = BOOK.offers as [Offer, Offer];
const KEY = "CONSTRUCTED-EXAMPLE-key";
const AT = 1_000_000;

/** The re-quote's book: a new quote id, the given offers. */
const next = (offers: Offer[]): QuoteBook => ({
  ...BOOK,
  quoteId: "CONSTRUCTED-EXAMPLE-quote-2",
  offers,
});
const lower = (offer: Offer): Offer => ({
  ...offer,
  floor: { ...offer.floor, raw: (offer.floor.raw - 1n) as Raw },
});

describe("resumeFrom", () => {
  it("records the clicked book, key and offer, or nothing without an offer", () => {
    expect(resumeFrom(KEY, BOOK, SECOND, AT)).toEqual({
      quoteId: BOOK.quoteId,
      key: KEY,
      offerId: SECOND.id,
      floor: SECOND.floor.raw,
      at: AT,
    });
    expect(resumeFrom(KEY, BOOK, null, AT)).toBeNull();
    expect(resumeFrom(null, BOOK, TOP, AT)).toBeNull();
  });
});

describe("resumeOn", () => {
  const from = resumeFrom(KEY, BOOK, SECOND, AT);
  if (from === null) throw new Error("no record");

  it("waits for a new book", () => {
    expect(resumeOn(from, KEY, null, AT + 1)).toEqual({ kind: "wait" });
    expect(resumeOn(from, KEY, BOOK, AT + 1)).toEqual({ kind: "wait" });
  });

  it("starts the clicked offer, not the new top one", () => {
    expect(resumeOn(from, KEY, next([TOP, SECOND]), AT + 1)).toEqual({
      kind: "start",
      offer: SECOND,
    });
  });

  it.each<[string, string, QuoteBook, number]>([
    ["the clicked offer is gone", KEY, next([TOP]), AT + 1],
    ["its floor is lower than the one shown", KEY, next([TOP, lower(SECOND)]), AT + 1],
    ["the inputs changed", "CONSTRUCTED-EXAMPLE-other-key", next([TOP, SECOND]), AT + 1],
    ["too late", KEY, next([TOP, SECOND]), AT + RESUME_MS + 1],
  ])("stops when %s", (_, key, book, now) => {
    expect(resumeOn(from, key, book, now)).toEqual({ kind: "stop" });
  });
});
