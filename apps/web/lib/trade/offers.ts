/**
 * What the offers table shows, in pure functions: the offers in the one ranking order
 * (@upb/core/rank, the same function the server ranks with), the metric that order is by (net,
 * or gross when some fee could not be priced), and the reasons behind every unknown.
 */
import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import type { Offer, QuoteBook, RouteHop, VsMarketReason } from "@upb/core/model/offer";
import { type RankedBy, rank, rankMetric } from "@upb/core/rank";

export interface OfferRow {
  offer: Offer;
  /** 1 = best. */
  rank: number;
  /** The value the order is by: net out, or gross out when rankedBy is "gross". */
  metric: bigint | null;
}

export interface RankedOffers {
  rankedBy: RankedBy;
  rows: OfferRow[];
}

/** The book's offers in rank order, each with the metric it was ranked by. */
export function rankedOffers(book: QuoteBook): RankedOffers {
  const ranked = rank(book.offers);
  return {
    rankedBy: ranked.rankedBy,
    rows: ranked.offers.map((offer, i) => ({
      offer,
      rank: i + 1,
      metric: rankMetric(offer, ranked.rankedBy),
    })),
  };
}

export function metricHeader(rankedBy: RankedBy): string {
  return rankedBy === "net" ? "You get (net)" : "You get (gross)";
}

/** Why the "You get" figure is unknown. */
export function metricWhy(offer: Offer): string {
  if (offer.net.fees === null) return "A fee could not be priced";
  return "Fees exceed the output";
}

/** The hover note on "vs market" when it is unknown or not usable for the risk gate. */
export function vsMarketWhy(reason: VsMarketReason | null, gateKnown: boolean): string | null {
  switch (reason) {
    case "no_reference":
      return "No CoinGecko price for this pair";
    case "stale_reference":
      return "CoinGecko price too old";
    case "age_unknown":
      return "Price age unknown";
    case null:
      return gateKnown ? null : "Price older than 60 s";
  }
}

export type TokenLookup = (mint: Mint) => TokenInfo | null;

/** A token list as a lookup by mint. */
export function tokenLookup(tokens: readonly TokenInfo[]): TokenLookup {
  const byMint = new Map(tokens.map((token) => [token.mint as string, token]));
  return (mint) => byMint.get(mint) ?? null;
}

/** Decimals and symbol of a fee's mint: SOL, or a token the screen knows. */
export function mintUnit(
  mint: Mint,
  tokens: TokenLookup,
): { decimals: number | null; symbol: string | null } {
  const token = tokens(mint);
  if (token !== null) return { decimals: token.decimals, symbol: token.symbol };
  if (mint === SOL_MINT) return { decimals: SOL_DECIMALS, symbol: "SOL" };
  return { decimals: null, symbol: null };
}

/** "Orca 60 %": a hop's venue and its share of the route. */
export function hopLabel(venue: string, shareBps: number): string {
  const whole = Math.trunc(shareBps / 100);
  const rest = shareBps % 100;
  return `${venue} ${rest === 0 ? whole : `${whole}.${rest.toString().padStart(2, "0")}`} %`;
}

/** Hops with stable keys (venue, mints, share, and a repeat count). */
export function keyedHops(hops: readonly RouteHop[]): { key: string; hop: RouteHop }[] {
  const seen = new Map<string, number>();
  return hops.map((hop) => {
    const base = `${hop.venue}:${hop.inMint}:${hop.outMint}:${hop.shareBps}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}:${n}`, hop };
  });
}
