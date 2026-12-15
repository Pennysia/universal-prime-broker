/**
 * Pure fail-closed math and SVG geometry helpers for Smart-Money Top 10 Traders,
 * 4-Band Holder Distribution, and 7d/30d Holder Count trend charts on `/t/[symbol]`.
 */
import { isAddress } from "@upb/core/model/amount";
import { formatCompact } from "../../lib/market/catalog";
import type {
  HolderDistribution,
  TokenIntelPayload,
  TopTraderWire,
} from "../../lib/market/token-intel";

export const MIN_SMART_MONEY_TRADERS = 3;
export const HOLDER_TREND_W = 560;
export const HOLDER_TREND_H = 128;
const TREND_PAD_L = 10;
const TREND_PAD_R = 56;
const TREND_PAD_T = 14;
const TREND_PAD_B = 22;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Resolves Smart-Money Avg Entry USD from an intel payload.
 * Fails closed to `null` unless >= 3 traders have finite positive `avgBuyPriceUsd`.
 */
export function resolveSmartMoneyAvgEntryUsd(intel: TokenIntelPayload | null): number | null {
  if (intel === null) return null;
  const traders = intel.topTraders;
  if (traders !== undefined) {
    return computeSmartMoneyAvgEntryUsd(traders);
  }
  const serverVal = intel.smartMoneyAvgEntryUsd;
  return serverVal !== null &&
    serverVal !== undefined &&
    Number.isFinite(serverVal) &&
    serverVal > 0
    ? serverVal
    : null;
}

/** Volume-weighted average entry (median fallback) requiring >= 3 positive `avgBuyPriceUsd` traders. */
export function computeSmartMoneyAvgEntryUsd(
  traders: readonly TopTraderWire[] | null | undefined,
): number | null {
  if (!traders || traders.length < MIN_SMART_MONEY_TRADERS) return null;
  const eligible = traders.filter(
    (t): t is TopTraderWire & { readonly avgBuyPriceUsd: number } =>
      t.avgBuyPriceUsd !== null && Number.isFinite(t.avgBuyPriceUsd) && t.avgBuyPriceUsd > 0,
  );
  if (eligible.length < MIN_SMART_MONEY_TRADERS) return null;

  const weighted = eligible.filter(
    (t): t is typeof t & { readonly totalBuyUsd: number } =>
      t.totalBuyUsd !== null && Number.isFinite(t.totalBuyUsd) && t.totalBuyUsd > 0,
  );
  if (weighted.length >= MIN_SMART_MONEY_TRADERS) {
    let sum = 0;
    let totalW = 0;
    for (const t of weighted) {
      sum += t.avgBuyPriceUsd * t.totalBuyUsd;
      totalW += t.totalBuyUsd;
    }
    const avg = totalW > 0 ? sum / totalW : Number.NaN;
    return Number.isFinite(avg) && avg > 0 ? avg : null;
  }

  const sorted = eligible.map((t) => t.avgBuyPriceUsd).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  const lo = sorted[mid - 1];
  if (hi === undefined) return null;
  const median = sorted.length % 2 === 1 ? hi : lo !== undefined ? (lo + hi) / 2 : Number.NaN;
  return Number.isFinite(median) && median > 0 ? median : null;
}

/** Percent profit/loss of a trader's avg entry vs current live price; null when either is invalid. */
export function computeCostBasisDeltaPct(
  livePriceUsd: number | null | undefined,
  avgBuyPriceUsd: number | null | undefined,
): number | null {
  if (
    livePriceUsd === null ||
    livePriceUsd === undefined ||
    avgBuyPriceUsd === null ||
    avgBuyPriceUsd === undefined ||
    !Number.isFinite(livePriceUsd) ||
    !Number.isFinite(avgBuyPriceUsd) ||
    livePriceUsd <= 0 ||
    avgBuyPriceUsd <= 0
  ) {
    return null;
  }
  const pct = ((livePriceUsd - avgBuyPriceUsd) / avgBuyPriceUsd) * 100;
  return Number.isFinite(pct) ? pct : null;
}

export interface HolderBandSegment {
  readonly id: "top10" | "next10" | "next20" | "rest";
  readonly label: string;
  readonly pct: number | null;
  readonly x: number;
  readonly width: number;
  readonly fill: string;
}

const BAND_SPECS: readonly {
  readonly id: HolderBandSegment["id"];
  readonly key: keyof HolderDistribution;
  readonly label: string;
  readonly fill: string;
}[] = [
  { id: "top10", key: "top10Pct", label: "Top 10", fill: "var(--chart-s1)" },
  { id: "next10", key: "next10Pct", label: "11-20", fill: "var(--chart-s2)" },
  { id: "next20", key: "next20Pct", label: "21-40", fill: "var(--chart-s4)" },
  { id: "rest", key: "restPct", label: "Rest", fill: "var(--chart-s3)" },
];

/** Projects 4-band holder distribution onto a pure-SVG bar width; null when all bands missing. */
export function buildHolderBandSegments(
  dist: HolderDistribution | null | undefined,
  barWidth = 600,
): readonly HolderBandSegment[] | null {
  if (!dist) return null;
  const rawValues = BAND_SPECS.map((spec) => {
    const v = dist[spec.key];
    return v !== null && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
  });
  if (!rawValues.some((v) => v !== null)) return null;
  const totalPct = rawValues.reduce<number>((acc, v) => acc + (v ?? 0), 0);
  const scale = totalPct > 100 ? 100 / totalPct : 1;

  let cursor = 0;
  return BAND_SPECS.map((spec, idx) => {
    const pct = rawValues[idx] ?? null;
    const rawW = pct !== null ? ((pct * scale) / 100) * barWidth : 0;
    const width = round1(Math.min(Math.max(0, barWidth - cursor), Math.max(0, rawW)));
    const x = round1(cursor);
    cursor += width;
    return { id: spec.id, label: spec.label, pct, x, width, fill: spec.fill };
  });
}

export interface HolderTrendGeometry {
  readonly polyline: string;
  readonly areaPath: string;
  readonly minCount: number;
  readonly maxCount: number;
  readonly startTs: number;
  readonly endTs: number;
  readonly lastX: number;
  readonly lastY: number;
  readonly baseY: number;
}

/** Projects 7d/30d holder count series onto a pure-SVG trend plot; null if < 2 valid points. */
export function buildHolderTrendGeometry(
  points: readonly { readonly ts: number; readonly count: number }[] | null | undefined,
): HolderTrendGeometry | null {
  if (!points || points.length < 2) return null;
  const valid = points
    .filter((p) => Number.isFinite(p.ts) && p.ts > 0 && Number.isFinite(p.count) && p.count >= 0)
    .sort((a, b) => a.ts - b.ts);
  if (valid.length < 2) return null;

  const first = valid[0];
  const last = valid[valid.length - 1];
  if (!first || !last) return null;

  let minCount = first.count;
  let maxCount = first.count;
  for (const p of valid) {
    if (p.count < minCount) minCount = p.count;
    if (p.count > maxCount) maxCount = p.count;
  }

  const plotW = HOLDER_TREND_W - TREND_PAD_L - TREND_PAD_R;
  const plotH = HOLDER_TREND_H - TREND_PAD_T - TREND_PAD_B;
  const baseY = TREND_PAD_T + plotH;
  const spanCount = maxCount - minCount;
  const spanTs = last.ts - first.ts;

  const coords = valid.map((p, idx) => {
    const fracX = spanTs > 0 ? (p.ts - first.ts) / spanTs : idx / (valid.length - 1);
    const x = round1(TREND_PAD_L + fracX * plotW);
    const y =
      spanCount === 0
        ? round1(TREND_PAD_T + plotH / 2)
        : round1(TREND_PAD_T + (1 - (p.count - minCount) / spanCount) * plotH);
    return { x, y };
  });
  const firstC = coords[0];
  const lastC = coords[coords.length - 1];
  if (!firstC || !lastC) return null;

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const linePart = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x} ${c.y}`).join("");
  const areaPath = `${linePart}L${lastC.x} ${baseY}L${firstC.x} ${baseY}Z`;

  return {
    polyline,
    areaPath,
    minCount,
    maxCount,
    startTs: first.ts,
    endTs: last.ts,
    lastX: lastC.x,
    lastY: lastC.y,
    baseY,
  };
}

export function formatSignedPct(pct: number | null, digits = 1): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
  return `${sign}${Math.abs(pct).toFixed(digits)}%`;
}

export function formatSignedCompactUsd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${formatCompact(Math.abs(v))}`;
}

export function formatShortUtcDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function formatCompactCount(n: number | null): string {
  if (n === null || !Number.isFinite(n) || n < 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString("en-US");
}

export function safeSolscanAccountHref(
  address: string,
  explorerUrl?: string | null,
): string | null {
  if (explorerUrl?.startsWith("https://")) {
    try {
      const u = new URL(explorerUrl);
      if (u.protocol === "https:") return u.href;
    } catch {
      // Fall through to canonical Solscan link.
    }
  }
  return isAddress(address) ? `https://solscan.io/account/${address}` : null;
}
