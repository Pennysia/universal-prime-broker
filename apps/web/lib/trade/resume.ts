/**
 * Resuming an order after a re-quote (design 6.3). A Swap on an offer about to expire, or a
 * Rebuild, re-quotes first; the next new book may start the order without a second click only
 * when it answers the same inputs (the same quote key) and still has the offer that was clicked,
 * with a floor no lower than the one shown. Anything else stops on the new book and waits for a
 * fresh click, so an order never starts on terms the person did not see.
 */
import type { Raw } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";

/** How long after the click a new book may still start the order it asked for. */
export const RESUME_MS = 8_000;

/** What the click was for: the book, inputs and offer on screen, and when. */
export interface ResumeFrom {
  quoteId: string;
  key: string;
  offerId: string;
  floor: Raw;
  at: number;
}

export type Resume =
  /** No new book yet. */
  | { kind: "wait" }
  /** The new book does not answer the click: show it and wait for a fresh click. */
  | { kind: "stop" }
  /** Start the order on this offer of the new book. */
  | { kind: "start"; offer: Offer };

/** The click's record, or null when there is no offer on screen to resume. */
export function resumeFrom(
  key: string | null,
  book: QuoteBook | null,
  offer: Offer | null,
  at: number,
): ResumeFrom | null {
  if (key === null || book === null || offer === null) return null;
  return { quoteId: book.quoteId, key, offerId: offer.id, floor: offer.floor.raw, at };
}

/** What the visible book (for `key`) means for a pending resume at `now`. */
export function resumeOn(
  from: ResumeFrom,
  key: string | null,
  book: QuoteBook | null,
  now: number,
): Resume {
  if (book === null || book.quoteId === from.quoteId) return { kind: "wait" };
  if (now - from.at > RESUME_MS || key !== from.key) return { kind: "stop" };
  const offer = book.offers.find((candidate) => candidate.id === from.offerId);
  if (offer === undefined || offer.floor.raw < from.floor) return { kind: "stop" };
  return { kind: "start", offer };
}
