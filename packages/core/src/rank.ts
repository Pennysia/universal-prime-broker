/**
 * The one ranking of offers. The column the user reads is the column we sort by: net when every
 * offer's net is known (its fees priced and not above its gross), otherwise gross, and the book
 * says which.
 */
import { diffCentiBps } from "./bps";
import type { CentiBps } from "./model/amount";
import { type Offer, PROVIDER_ORDER, type RankFn } from "./model/offer";

export type RankedBy = "net" | "gross";

/** The value an offer is ranked and displayed by: net out, or gross out. */
export function rankMetric(offer: Offer, rankedBy: RankedBy): bigint | null {
  return rankedBy === "net" ? offer.net.net : offer.out.raw;
}

function desc(a: bigint, b: bigint): number {
  return a > b ? -1 : a < b ? 1 : 0;
}

function providerIndex(offer: Offer): number {
  const i = PROVIDER_ORDER.indexOf(offer.provider);
  return i === -1 ? PROVIDER_ORDER.length : i;
}

/** Best first: metric, then the higher signed floor, then provider order, then id. */
export function compareOffers(a: Offer, b: Offer, rankedBy: RankedBy): number {
  const ma = rankMetric(a, rankedBy) ?? -1n;
  const mb = rankMetric(b, rankedBy) ?? -1n;
  return (
    desc(ma, mb) ||
    desc(a.floor.raw, b.floor.raw) ||
    providerIndex(a) - providerIndex(b) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Net desc when every net is known; otherwise gross desc with rankedBy "gross". */
export const rank: RankFn = (offers) => {
  const rankedBy: RankedBy = offers.every((o) => o.net.net !== null) ? "net" : "gross";
  return { offers: [...offers].sort((a, b) => compareOffers(a, b, rankedBy)), rankedBy };
};

/** How much worse an offer is than the best, on the ranking metric (positive = worse). */
export function vsBestCentiBps(offer: Offer, best: Offer, rankedBy: RankedBy): CentiBps | null {
  const mine = rankMetric(offer, rankedBy);
  const top = rankMetric(best, rankedBy);
  return mine === null || top === null ? null : diffCentiBps(mine, top);
}
