/**
 * Pure consolidated multi-venue L2 orderbook engine and real L2 depth walker:
 * - Preserves per-level venue attribution for instant client-side multi-venue filtering
 * - Computes crossed-book-safe reference mid-price (median of healthy venue mids)
 * - Detects cross-venue crossed spreads and fee-adjusted arbitrage edge (`arbEdgeBps`)
 * - Walks real resting L2 levels to compute exact size-aware VWAP entry & impact bps
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { ParsedL2Book } from "./adapters/omnichain-book";
import { L2_PERPS_VENUES, type L2PerpsVenueId, type PerpsMarket, type PerpsSide } from "./types";

const MAX_SINGLE_LEVELS = 20;
const MAX_CONSOLIDATED_LEVELS = 40;

/** Verified Tier-1 taker fees (bps) used only for cross-venue fee-adjusted arb calculations. */
export const L2_VENUE_TAKER_FEE_BPS: Readonly<Record<L2PerpsVenueId, number>> = {
  pacifica: 4.0,
  phoenix: 3.5,
  bulk: 3.5,
  bullet: 0.0,
  imperial: 3.5,
  velocity: 2.0,
  hyperliquid: 4.5,
  aster: 3.5,
  backpack: 5.0,
};

export interface PerpsBookLevel {
  readonly price: number;
  readonly size: number;
  readonly total: number;
  readonly venue?: L2PerpsVenueId;
}

export interface PerpsBookVenueStat {
  readonly venue: L2PerpsVenueId;
  readonly healthy: boolean;
  readonly latencyMs: number | null;
  readonly stale: boolean;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
}

export interface PerpsOrderbookResponse {
  readonly symbol: string;
  readonly mode: "l2";
  readonly venue: string | null;
  readonly venues?: readonly L2PerpsVenueId[];
  readonly bids: readonly PerpsBookLevel[];
  readonly asks: readonly PerpsBookLevel[];
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  readonly crossed?: boolean;
  readonly arbEdgeBps?: number | null;
  readonly venueStats?: readonly PerpsBookVenueStat[];
  readonly observedAt: UnixMs | null;
  readonly source: string | null;
  readonly reason: string | null;
}

export interface VenueBookInput {
  readonly venue: L2PerpsVenueId;
  readonly book: ParsedL2Book;
  readonly latencyMs?: number | null;
  readonly stale?: boolean;
}

const roundClean = (v: number): number => Number(v.toPrecision(12));

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1];
  const b = sorted[mid];
  return a !== undefined && b !== undefined ? (a + b) / 2 : null;
}

function buildAttributedSide(
  books: readonly VenueBookInput[],
  side: "bids" | "asks",
  desc: boolean,
): PerpsBookLevel[] {
  const singleVenue = books.length === 1;
  const limit = singleVenue ? MAX_SINGLE_LEVELS : MAX_CONSOLIDATED_LEVELS;
  const keyed = new Map<string, { price: number; size: number; venue: L2PerpsVenueId }>();
  for (const entry of books) {
    const levels = side === "bids" ? entry.book.bids : entry.book.asks;
    for (const lv of levels) {
      if (
        !Number.isFinite(lv.price) ||
        !Number.isFinite(lv.size) ||
        lv.price <= 0 ||
        lv.size <= 0
      ) {
        continue;
      }
      const key = `${entry.venue}:${lv.price}`;
      const existing = keyed.get(key);
      if (existing === undefined) {
        keyed.set(key, { price: lv.price, size: lv.size, venue: entry.venue });
      } else {
        existing.size += lv.size;
      }
    }
  }
  const sorted = [...keyed.values()]
    .sort((a, b) => (desc ? b.price - a.price : a.price - b.price))
    .slice(0, limit);
  let cumulative = 0;
  return sorted.map((row) => {
    const cleanSize = roundClean(row.size);
    cumulative = roundClean(cumulative + cleanSize);
    return { price: row.price, size: cleanSize, total: cumulative, venue: row.venue };
  });
}

export function consolidateBooks(
  symbol: string,
  books: readonly VenueBookInput[],
  observedAt: UnixMs,
  extraStats: readonly PerpsBookVenueStat[] = [],
): PerpsOrderbookResponse {
  const freshBooks = books.filter((b) => b.stale !== true);
  // Exclude stale venues whenever fresh venues exist so stale quotes never cause phantom crossed
  // spreads; only fall back to stale levels when every requested venue (e.g. single-venue view) is stale.
  const activeBooks = freshBooks.length > 0 ? freshBooks : books;
  const bids = buildAttributedSide(activeBooks, "bids", true);
  const asks = buildAttributedSide(activeBooks, "asks", false);

  const venueMids: number[] = [];
  const venueStats: PerpsBookVenueStat[] = [];
  let bestEffBid = -Infinity;
  let bestEffAsk = Infinity;

  for (const entry of books) {
    let vBid: number | null = null;
    let vAsk: number | null = null;
    for (const lv of entry.book.bids) {
      if (lv.price > 0 && lv.size > 0 && (vBid === null || lv.price > vBid)) vBid = lv.price;
    }
    for (const lv of entry.book.asks) {
      if (lv.price > 0 && lv.size > 0 && (vAsk === null || lv.price < vAsk)) vAsk = lv.price;
    }
    const isFresh = entry.stale !== true;
    const healthy = isFresh && vBid !== null && vAsk !== null && vAsk >= vBid;
    if (healthy && vBid !== null && vAsk !== null) {
      venueMids.push((vBid + vAsk) / 2);
      const fee = L2_VENUE_TAKER_FEE_BPS[entry.venue] / 10_000;
      bestEffBid = Math.max(bestEffBid, vBid * (1 - fee));
      bestEffAsk = Math.min(bestEffAsk, vAsk * (1 + fee));
    }
    venueStats.push({
      venue: entry.venue,
      healthy: vBid !== null || vAsk !== null,
      latencyMs: entry.latencyMs ?? null,
      stale: entry.stale === true,
      bestBid: vBid,
      bestAsk: vAsk,
    });
  }
  for (const stat of extraStats) {
    if (!venueStats.some((s) => s.venue === stat.venue)) venueStats.push(stat);
  }

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const hasTwo = bestBid !== null && bestAsk !== null;
  const medMid = medianOf(venueMids);
  const midPrice =
    medMid !== null ? roundClean(medMid) : hasTwo ? roundClean((bestBid + bestAsk) / 2) : null;
  const spreadBps =
    hasTwo && midPrice !== null && midPrice > 0
      ? Math.round(((bestAsk - bestBid) / midPrice) * 1_000_000) / 100
      : null;
  const crossed = hasTwo && bestBid > bestAsk;
  const arbEdgeBps =
    freshBooks.length >= 2 &&
    midPrice !== null &&
    midPrice > 0 &&
    Number.isFinite(bestEffBid) &&
    Number.isFinite(bestEffAsk)
      ? Math.round(((bestEffBid - bestEffAsk) / midPrice) * 1_000_000) / 100
      : null;

  const venues = activeBooks.map((b) => b.venue);
  const venue = venues.join("+");
  return {
    symbol,
    mode: "l2",
    venue,
    venues,
    bids,
    asks,
    midPrice,
    spreadBps,
    crossed,
    arbEdgeBps,
    venueStats,
    observedAt,
    source: venue,
    reason: null,
  };
}

export interface L2WalkResult {
  readonly vwapPriceUsd: number;
  readonly topPriceUsd: number;
  readonly impactBps: number;
}

/**
 * Walks real resting L2 levels to compute exact VWAP execution price and price impact (bps)
 * for a given USD notional. Returns `null` if resting depth cannot cover the full notional
 * (never synthesizes depth beyond actual exchange quotes).
 */
export function walkL2BookForNotional(
  book: ParsedL2Book,
  side: PerpsSide,
  sizeUsd: number,
): L2WalkResult | null {
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) return null;
  const raw = side === "long" ? book.asks : book.bids;
  const levels = raw
    .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.price > 0 && l.size > 0)
    .sort((a, b) => (side === "long" ? a.price - b.price : b.price - a.price));
  const top = levels[0];
  if (top === undefined) return null;

  let remainingUsd = sizeUsd;
  let totalBase = 0;
  for (const lv of levels) {
    const levelUsd = lv.price * lv.size;
    const takeUsd = Math.min(remainingUsd, levelUsd);
    totalBase += takeUsd / lv.price;
    remainingUsd -= takeUsd;
    if (remainingUsd <= 1e-6) break;
  }
  if (remainingUsd > 1e-4 || totalBase <= 0) return null;

  const vwap = sizeUsd / totalBase;
  if (!Number.isFinite(vwap) || vwap <= 0) return null;
  const rawImpact =
    side === "long"
      ? ((vwap - top.price) / top.price) * 10_000
      : ((top.price - vwap) / top.price) * 10_000;
  return {
    vwapPriceUsd: roundClean(vwap),
    topPriceUsd: top.price,
    impactBps: Math.max(0, Math.round(rawImpact * 100) / 100),
  };
}

/**
 * Overlays a live L2 book onto a venue market for real-time previews: uses exact L2 VWAP + impact
 * when resting depth covers `sizeUsd`, otherwise falls back to live L2 mid-price.
 */
export function applyLiveL2ToMarket(
  market: PerpsMarket,
  side: PerpsSide,
  sizeUsd: number,
  live: { readonly book: ParsedL2Book; readonly observedAt: UnixMs } | null,
): { readonly market: PerpsMarket; readonly impactBps: number | null } {
  if (live === null || !(L2_PERPS_VENUES as readonly string[]).includes(market.venue)) {
    return { market, impactBps: null };
  }
  const walked = sizeUsd > 0 ? walkL2BookForNotional(live.book, side, sizeUsd) : null;
  if (walked !== null) {
    return {
      market: {
        ...market,
        markPriceUsd: String(walked.vwapPriceUsd),
        observedAt: unixMs(Math.min(live.observedAt, market.observedAt)),
      },
      impactBps: walked.impactBps,
    };
  }
  const bestBid = live.book.bids[0]?.price;
  const bestAsk = live.book.asks[0]?.price;
  if (!bestBid || !bestAsk || bestBid <= 0 || bestAsk <= 0) return { market, impactBps: null };
  const mid = Number(((bestBid + bestAsk) / 2).toPrecision(10));
  if (!Number.isFinite(mid) || mid <= 0) return { market, impactBps: null };
  return {
    market: {
      ...market,
      markPriceUsd: String(mid),
      observedAt: unixMs(Math.min(live.observedAt, market.observedAt)),
    },
    impactBps: null,
  };
}
