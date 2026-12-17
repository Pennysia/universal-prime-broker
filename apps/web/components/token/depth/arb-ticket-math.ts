/**
 * Cross-venue perpetual basis / arbitrage pair detector and exact bigint capture estimator.
 * Scans live consolidated L2 bids & asks to locate the highest net-of-fee spread between
 * distinct venues, distinguishing overall market spread from Solana-executable pairs.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { PerpsVenueId } from "../provider-groups";
import type { OrderbookLevel } from "./types";

export const EXECUTABLE_ARB_VENUES = new Set<string>([
  "pacifica",
  "bulk",
  "gmtrade",
  "jupiter_perps",
]);

/** Conservative taker fee schedules in basis points (e.g. 4 = 4.0 bps). */
const TAKER_FEE_BPS: Readonly<Record<string, number>> = {
  pacifica: 4,
  bulk: 3.5,
  gmtrade: 2.4,
  jupiter_perps: 6,
  phoenix: 2,
  bullet: 0,
  imperial: 4,
  velocity: 5,
  hyperliquid: 4.5,
  backpack: 5,
  drift: 5,
  aster: 3.5,
};

const DEFAULT_FEE_BPS = 5;
const USD_SCALE = 6;

export interface ArbPairCandidate {
  readonly longVenue: string;
  readonly shortVenue: string;
  readonly longPrice: number;
  readonly shortPrice: number;
  readonly longFeeBps: number;
  readonly shortFeeBps: number;
  readonly grossBps: number;
  readonly netBps: number;
  readonly executable: boolean;
}

function feeBpsOf(venue: string): number {
  return TAKER_FEE_BPS[venue] ?? DEFAULT_FEE_BPS;
}

function pickBestPair(
  asks: readonly OrderbookLevel[],
  bids: readonly OrderbookLevel[],
  executableOnly: boolean,
): ArbPairCandidate | null {
  const byVenueAsk = new Map<string, OrderbookLevel>();
  for (const lvl of asks) {
    if (!lvl.venue || lvl.price <= 0) continue;
    if (executableOnly && !EXECUTABLE_ARB_VENUES.has(lvl.venue)) continue;
    const prev = byVenueAsk.get(lvl.venue);
    if (prev === undefined || lvl.price < prev.price) byVenueAsk.set(lvl.venue, lvl);
  }

  const byVenueBid = new Map<string, OrderbookLevel>();
  for (const lvl of bids) {
    if (!lvl.venue || lvl.price <= 0) continue;
    if (executableOnly && !EXECUTABLE_ARB_VENUES.has(lvl.venue)) continue;
    const prev = byVenueBid.get(lvl.venue);
    if (prev === undefined || lvl.price > prev.price) byVenueBid.set(lvl.venue, lvl);
  }

  let best: ArbPairCandidate | null = null;
  for (const [askVenue, askLvl] of byVenueAsk) {
    for (const [bidVenue, bidLvl] of byVenueBid) {
      if (askVenue === bidVenue) continue;
      if (bidLvl.price <= askLvl.price) continue;
      const mid = (askLvl.price + bidLvl.price) / 2;
      if (mid <= 0) continue;
      const grossBps = Math.round(((bidLvl.price - askLvl.price) / mid) * 100_000) / 10;
      const longFeeBps = feeBpsOf(askVenue);
      const shortFeeBps = feeBpsOf(bidVenue);
      const netBps = Math.round((grossBps - longFeeBps - shortFeeBps) * 10) / 10;
      const candidate: ArbPairCandidate = {
        longVenue: askVenue,
        shortVenue: bidVenue,
        longPrice: askLvl.price,
        shortPrice: bidLvl.price,
        longFeeBps,
        shortFeeBps,
        grossBps,
        netBps,
        executable: EXECUTABLE_ARB_VENUES.has(askVenue) && EXECUTABLE_ARB_VENUES.has(bidVenue),
      };
      if (best === null || candidate.netBps > best.netBps) best = candidate;
    }
  }
  return best;
}

export interface ArbOpportunitySummary {
  readonly headline: ArbPairCandidate | null;
  readonly executablePair: ArbPairCandidate | null;
}

/** Finds both the overall crossed-venue arb pair and the best Solana-executable pair. */
export function findArbOpportunity(
  asks: readonly OrderbookLevel[],
  bids: readonly OrderbookLevel[],
): ArbOpportunitySummary {
  const headline = pickBestPair(asks, bids, false);
  const executablePair = headline?.executable ? headline : pickBestPair(asks, bids, true);
  return { headline, executablePair };
}

/** Pure bigint estimate of net USD capture for equal notional across Long + Short legs. */
export function estimateArbCaptureUsd(params: {
  readonly collateralPerLegUsd: string;
  readonly leverage: number;
  readonly netBps: number;
}): { readonly notionalPerLegUsd: string; readonly estNetUsd: string } | null {
  const col = parseDecimal(params.collateralPerLegUsd.trim(), USD_SCALE, "refuse");
  if (!col.ok || col.value <= 0n || !Number.isFinite(params.leverage) || params.leverage < 1) {
    return null;
  }
  const levBig = BigInt(Math.round(params.leverage));
  const notionalE6 = col.value * levBig;
  const netCentiBps = BigInt(Math.round(params.netBps * 100));
  const captureE6 = (notionalE6 * netCentiBps) / 1_000_000n;
  const formatUsd = (v: bigint, signed: boolean): string => {
    const neg = v < 0n;
    const abs = neg ? -v : v;
    const raw = toDecimalString(abs, USD_SCALE);
    const [whole = "0", frac = ""] = raw.split(".");
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const cents = frac.slice(0, 2).padEnd(2, "0");
    return `${neg ? "-" : signed ? "+" : ""}$${grouped}.${cents}`;
  };
  return {
    notionalPerLegUsd: formatUsd(notionalE6, false),
    estNetUsd: formatUsd(captureE6, true),
  };
}

export function asExecutablePerpsVenue(venue: string): PerpsVenueId | null {
  return EXECUTABLE_ARB_VENUES.has(venue) ? (venue as PerpsVenueId) : null;
}
