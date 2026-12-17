/**
 * Pure view-model helpers for multi-venue L2 orderbooks (used by both `TokenOrderbook`
 * and `PerpsOrderbookPanel`): instant client-side venue filtering, per-level venue codes,
 * bid/ask depth imbalance calculation, crossed-spread & arb-edge formatting, and venue health.
 */

import { formatCompact, formatUsd } from "../../../lib/market/catalog";

export type BookVenueId =
  | "pacifica"
  | "phoenix"
  | "bulk"
  | "bullet"
  | "imperial"
  | "velocity"
  | "hyperliquid"
  | "aster"
  | "backpack";

export const ALL_L2_BOOK_VENUES: readonly (readonly [BookVenueId, string, string])[] = [
  ["pacifica", "Pacifica", "PAC"],
  ["phoenix", "Phoenix", "PHX"],
  ["bulk", "Bulk", "BLK"],
  ["bullet", "Bullet", "BUL"],
  ["imperial", "Imperial", "IMP"],
  ["velocity", "Velocity", "VEL"],
  ["hyperliquid", "Hyperliquid", "HLP"],
  ["aster", "Aster", "AST"],
  ["backpack", "Backpack", "BPK"],
];

export const SOLANA_L2_BOOK_VENUES: readonly (readonly [BookVenueId, string, string])[] =
  ALL_L2_BOOK_VENUES.slice(0, 6);

export const VENUE_NAME_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  ALL_L2_BOOK_VENUES.map(([id, name]) => [id, name]),
);

export const VENUE_SHORT_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  ALL_L2_BOOK_VENUES.map(([id, , short]) => [id, short]),
);

export interface ViewBookLevel {
  readonly price: number;
  readonly size: number;
  readonly total: number;
  readonly venue?: string;
}

export interface ViewVenueStat {
  readonly venue: string;
  readonly healthy: boolean;
  readonly latencyMs: number | null;
  readonly stale: boolean;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
}

/** Filters levels by enabled venues (empty set = all) and recomputes cumulative totals. */
export function filterBookSide(
  levels: readonly ViewBookLevel[],
  enabledVenues: ReadonlySet<BookVenueId>,
  maxRows: number,
): ViewBookLevel[] {
  const filtered =
    enabledVenues.size === 0
      ? levels
      : levels.filter((lv) => lv.venue === undefined || enabledVenues.has(lv.venue as BookVenueId));
  let cum = 0;
  return filtered.slice(0, maxRows).map((lv) => {
    cum = Math.round((cum + lv.size) * 1e6) / 1e6;
    return { ...lv, total: cum };
  });
}

/** Computes bid share percentage (0-100) from visible bid and ask depth totals. */
export function bidImbalancePct(
  bids: readonly ViewBookLevel[],
  asks: readonly ViewBookLevel[],
): number | null {
  const bidDepth = bids.at(-1)?.total ?? 0;
  const askDepth = asks.at(-1)?.total ?? 0;
  const total = bidDepth + askDepth;
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.max(1, Math.min(99, Math.round((bidDepth / total) * 100)));
}

/** Summarizes live venue health count and median latency from `venueStats`. */
export function summarizeVenueHealth(stats: readonly ViewVenueStat[] | undefined): {
  readonly liveCount: number;
  readonly totalCount: number;
  readonly medianMs: number | null;
} | null {
  if (!stats || stats.length === 0) return null;
  const live = stats.filter((s) => s.healthy && !s.stale);
  const latencies = live
    .map((s) => s.latencyMs)
    .filter((ms): ms is number => ms !== null && ms > 0)
    .sort((a, b) => a - b);
  const medianMs =
    latencies.length > 0 ? (latencies[Math.floor(latencies.length / 2)] ?? null) : null;
  return { liveCount: live.length, totalCount: stats.length, medianMs };
}

/** Formats crossed or normal spread label cleanly. */
export function formatCrossedOrSpreadBps(
  spreadBps: number | null | undefined,
  crossed?: boolean,
): string {
  if (spreadBps === null || spreadBps === undefined || !Number.isFinite(spreadBps)) return "—";
  if (crossed || spreadBps < 0) return `Crossed ${Math.abs(spreadBps).toFixed(1)} bps`;
  return `${spreadBps.toFixed(2)} bps`;
}

export function formatBookSize(size: number): string {
  if (!Number.isFinite(size)) return "—";
  if (size >= 10_000) return formatCompact(size).replace(/^\$/, "");
  return size >= 1 ? size.toFixed(2) : size.toFixed(4);
}

export function formatBookPriceBare(price: number): string {
  return Number.isFinite(price) ? formatUsd(price).replace(/^\$/, "") : "—";
}

export function formatBookVenueLabel(mode: string, venue: string | null | undefined): string {
  if (mode === "depth") return "Spot depth";
  if (!venue) return "L2 Orderbook";
  const parts = venue.split("+").map((id) => VENUE_NAME_MAP[id] ?? id);
  return parts.length > 3
    ? `${parts.slice(0, 3).join(" + ")} +${parts.length - 3} L2`
    : `${parts.join(" + ")} L2`;
}

export function formatBookSpreadSummary(
  bestAsk: { readonly price: number } | undefined,
  bestBid: { readonly price: number } | undefined,
  spreadBps: number | null,
  crossed?: boolean,
): string {
  if (crossed || (spreadBps !== null && spreadBps < 0)) {
    return formatCrossedOrSpreadBps(spreadBps, true);
  }
  if (bestAsk && bestBid && bestAsk.price >= bestBid.price) {
    const diff = bestAsk.price - bestBid.price;
    const pct =
      spreadBps !== null && Number.isFinite(spreadBps)
        ? spreadBps / 100
        : bestAsk.price > 0
          ? (diff / bestAsk.price) * 100
          : null;
    const diffText = diff >= 0.01 ? `$${diff.toFixed(2)}` : formatUsd(diff);
    return `Spread: ${diffText}${pct !== null ? ` (${pct.toFixed(2)}%)` : ""}`;
  }
  if (spreadBps !== null && Number.isFinite(spreadBps)) {
    return `Spread: ${(spreadBps / 100).toFixed(2)}%`;
  }
  return "Spread: —";
}
