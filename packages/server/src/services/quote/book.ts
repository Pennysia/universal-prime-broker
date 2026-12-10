/**
 * Offers and the quote book. Each provider quote becomes one Offer: its gross out from the
 * endpoint we execute, our floor (floorAfterSlippage, signed exactly into the guard), our fee
 * lines plus any the provider discloses, the one netOut, and the gross out against the market.
 * The book ranks them with the one rank (net when every net is known, else gross, and says
 * which). An offer the wire contract would refuse is dropped and its provider marked
 * invalid_response, so one bad quote never takes the whole book down.
 */
import { parseWire, toWire } from "@upb/core/contract/codec";
import { OfferSchema } from "@upb/core/contract/quote";
import { netOut } from "@upb/core/fees";
import type { UnixMs } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import {
  OFFER_TTL_MS,
  type Offer,
  type ProviderOutcome,
  type QuoteBook,
  type QuoteRequest,
} from "@upb/core/model/offer";
import { rank } from "@upb/core/rank";
import type { ProviderQuote } from "@upb/sources/types";
import { decimalsOf, type MarketReference, usdLookup, vsMarket } from "./reference";
import { ourFloor, type Pair } from "./request";

export interface OfferInputs {
  request: QuoteRequest;
  pair: Pair;
  /** Our own lines (base, priority, tip, rent); the provider's are appended. */
  ourFees: readonly FeeLine[];
  market: MarketReference;
  now: UnixMs;
}

export function offerOf(quote: ProviderQuote, inputs: OfferInputs): Offer {
  const { request, pair, market, now } = inputs;
  const out = { mint: request.buy, raw: quote.out };
  const fees = [...inputs.ourFees, ...quote.fees];
  const cap = quote.quotedAt + OFFER_TTL_MS;
  return {
    id: `${quote.provider}:${quote.routeHash}`,
    provider: quote.provider,
    sell: { mint: request.sell, raw: request.amount },
    out,
    floor: { raw: ourFloor(quote.out, request), enforcedBy: "lighthouse" },
    fees,
    net: netOut(out, fees, usdLookup(market.usd), now, decimalsOf(pair)),
    vsMarket: vsMarket(out, market.reference, now),
    route: { hops: quote.route },
    providerImpactPct: quote.providerImpactPct,
    quotedAt: quote.quotedAt,
    expiresAt: (quote.expiresAt === null ? cap : Math.min(quote.expiresAt, cap)) as UnixMs,
  };
}

export interface BookInputs extends OfferInputs {
  quoteId: string;
  quotes: readonly ProviderQuote[];
  outcomes: readonly ProviderOutcome[];
}

export interface BuiltBook {
  /** null when no offer survived (the route answers no_offers). */
  book: QuoteBook | null;
  /** The provider quote behind each offer id, for build. Server-only. */
  quotes: ReadonlyMap<string, ProviderQuote>;
  outcomes: ProviderOutcome[];
}

export function buildBook(inputs: BookInputs): BuiltBook {
  const outcomes = [...inputs.outcomes];
  const offers: Offer[] = [];
  const quotes = new Map<string, ProviderQuote>();
  for (const quote of inputs.quotes) {
    const offer = offerOf(quote, inputs);
    const wireOk = parseWire(OfferSchema, toWire(offer)).ok;
    if (!wireOk || quotes.has(offer.id)) {
      const i = outcomes.findIndex((o) => o.provider === quote.provider);
      const ms = outcomes[i]?.ms ?? null;
      if (i >= 0) outcomes[i] = { provider: quote.provider, status: "invalid_response", ms };
      continue;
    }
    // A quote that is already past its expiry is not offered.
    if (offer.expiresAt <= inputs.now) continue;
    offers.push(offer);
    quotes.set(offer.id, quote);
  }
  if (offers.length === 0) return { book: null, quotes: new Map(), outcomes };
  const ranked = rank(offers);
  const book: QuoteBook = {
    quoteId: inputs.quoteId,
    request: inputs.request,
    createdAt: inputs.now,
    expiresAt: Math.min(...ranked.offers.map((o) => o.expiresAt)) as UnixMs,
    rankedBy: ranked.rankedBy,
    offers: ranked.offers,
    outcomes,
    reference: inputs.market.reference,
  };
  return { book, quotes, outcomes };
}
