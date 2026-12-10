/**
 * Quote wire schemas: the request (as JSON and as a URL query), offers, provider outcomes,
 * the Shop reference and the quote book. Offers are checked for their own invariants
 * (floor ≤ out, net = gross − fees) so a client never shows an inconsistent row.
 */
import * as v from "valibot";
import { MAX_SLIPPAGE_BPS } from "../model/amount";
import type { NetOut } from "../model/fees";
import type {
  Offer,
  ProviderOutcome,
  ProviderStatus,
  QuoteBook,
  QuoteRequest,
  RouteHop,
  ShopReference,
  VsMarketReason,
} from "../model/offer";
import {
  CentiBpsSchema,
  CountSchema,
  MintSchema,
  PositiveRawSchema,
  picklistOf,
  RawSchema,
  TakerSchema,
  text,
  UnixMsSchema,
  type WireSchema,
} from "./primitives";
import {
  FeeLineSchema,
  IdSchema,
  ObservedPriceSchema,
  ProviderIdSchema,
  TokenAmountSchema,
} from "./values";

const SlippageSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_SLIPPAGE_BPS));

/** A quote request as JSON (inside a quote book). */
export const QuoteRequestSchema: WireSchema<QuoteRequest> = v.pipe(
  v.object({
    sell: MintSchema,
    buy: MintSchema,
    amount: PositiveRawSchema,
    slippageBps: SlippageSchema,
    taker: v.nullable(TakerSchema),
  }),
  v.check((r) => r.sell !== r.buy, "sell and buy must differ"),
);

/** GET /api/v1/quote?sell&buy&amount&slippageBps[&taker]: every value is a string. */
export const QuoteQuerySchema: WireSchema<QuoteRequest> = v.pipe(
  v.strictObject({
    sell: MintSchema,
    buy: MintSchema,
    amount: PositiveRawSchema,
    slippageBps: v.pipe(
      v.string(),
      v.regex(/^[1-9]\d{0,4}$/, "not a whole number of bps"),
      v.transform((bps) => Number.parseInt(bps, 10)),
      SlippageSchema,
    ),
    taker: v.optional(TakerSchema),
  }),
  v.check((r) => r.sell !== r.buy, "sell and buy must differ"),
  v.transform((q) => ({ ...q, taker: q.taker ?? null })),
);

/** The query string for a request (the inverse of QuoteQuerySchema). */
export function quoteQuery(request: QuoteRequest): URLSearchParams {
  const params = new URLSearchParams({
    sell: request.sell,
    buy: request.buy,
    amount: request.amount.toString(),
    slippageBps: request.slippageBps.toString(),
  });
  if (request.taker !== null) params.set("taker", request.taker);
  return params;
}

/**
 * netOut's three outcomes: fees unknown (fees and net null); fees above the gross (fees known,
 * net null, since a Raw cannot be negative and 0 would hide the loss); otherwise net is
 * exactly gross − fees.
 */
const NetOutSchema: WireSchema<NetOut> = v.pipe(
  v.object({
    gross: RawSchema,
    fees: v.nullable(RawSchema),
    net: v.nullable(RawSchema),
    conversion: v.array(ObservedPriceSchema),
  }),
  v.check(
    (n) =>
      n.fees === null
        ? n.net === null
        : n.fees > n.gross
          ? n.net === null
          : n.net !== null && n.gross - n.fees === n.net,
    "net must be gross − fees; null when fees are unknown or exceed the gross",
  ),
);

const VsMarketReasonSchema = picklistOf<VsMarketReason>({
  no_reference: true,
  stale_reference: true,
  age_unknown: true,
});

const RouteHopSchema: WireSchema<RouteHop> = v.object({
  venue: text(64),
  inMint: MintSchema,
  outMint: MintSchema,
  shareBps: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(10_000)),
});

export const OfferSchema: WireSchema<Offer> = v.pipe(
  v.object({
    id: text(128),
    provider: ProviderIdSchema,
    sell: TokenAmountSchema,
    out: TokenAmountSchema,
    floor: v.object({ raw: RawSchema, enforcedBy: v.literal("lighthouse") }),
    fees: v.array(FeeLineSchema),
    net: NetOutSchema,
    vsMarket: v.object({
      costCentiBps: v.nullable(CentiBpsSchema),
      reason: v.nullable(VsMarketReasonSchema),
      gateKnown: v.boolean(),
    }),
    route: v.object({ hops: v.array(RouteHopSchema) }),
    providerImpactPct: v.nullable(v.pipe(v.number(), v.finite())),
    quotedAt: UnixMsSchema,
    expiresAt: UnixMsSchema,
  }),
  v.check((o) => o.id.startsWith(`${o.provider}:`), "offer id must start with its provider"),
  v.check((o) => o.floor.raw <= o.out.raw, "floor above out"),
  v.check((o) => o.net.gross === o.out.raw, "net.gross must equal out"),
  v.check((o) => o.expiresAt >= o.quotedAt, "expires before it was quoted"),
);

const ProviderStatusSchema = picklistOf<ProviderStatus>({
  ok: true,
  no_route: true,
  rate_limited: true,
  paced: true,
  timeout: true,
  invalid_response: true,
  unavailable: true,
  needs_key: true,
  needs_wallet: true,
});

export const ProviderOutcomeSchema: WireSchema<ProviderOutcome> = v.object({
  provider: ProviderIdSchema,
  status: ProviderStatusSchema,
  ms: v.nullable(CountSchema),
});

export const ShopReferenceSchema: WireSchema<ShopReference> = v.object({
  sell: v.nullable(ObservedPriceSchema),
  buy: v.nullable(ObservedPriceSchema),
  marketOut: v.nullable(RawSchema),
});

export const QuoteBookSchema: WireSchema<QuoteBook> = v.pipe(
  v.object({
    quoteId: IdSchema,
    request: QuoteRequestSchema,
    createdAt: UnixMsSchema,
    expiresAt: UnixMsSchema,
    rankedBy: v.picklist(["net", "gross"]),
    offers: v.array(OfferSchema),
    outcomes: v.array(ProviderOutcomeSchema),
    reference: ShopReferenceSchema,
  }),
  v.check((b) => b.expiresAt >= b.createdAt, "expires before it was created"),
  v.check((b) => new Set(b.offers.map((o) => o.id)).size === b.offers.length, "duplicate offer id"),
);
