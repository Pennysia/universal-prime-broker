/**
 * TradingView-style adaptive time-bucketing, zero-overlap bar slot layout, and honest linear
 * volume scaling (with extreme-outlier P96 soft-knee guard) for `MultiRangeChartPlot`.
 */

import type { VolumeBar } from "./chart-overlays";
import type { ChartOverlays } from "./types";

const MAX_BARS = 76;
const DAY_MS = 86_400_000;
const MIN_BAR_W = 1.5;
const MAX_BAR_W = 12;
const MIN_BAR_H = 2;

export interface BucketedVolumeBar {
  readonly t0: number;
  readonly t1: number;
  readonly v: number;
}

export interface VolumeBucketPlan {
  readonly bars: readonly BucketedVolumeBar[];
  readonly bucketCount: number;
  readonly bucketMs: number;
  readonly rollingSubDay: boolean;
}

/** Picks a clean integer consolidation factor `k` so bars neither overlap nor leave ragged holes. */
function chooseConsolidation(
  bars: readonly VolumeBar[],
  tStart: number,
  tEnd: number,
  periodMs: number,
  isDailyOrLonger: boolean,
): number {
  const tSpan = tEnd - tStart;
  const rawSlots = Math.max(1, Math.round(tSpan / periodMs));
  // 1) Long timeframes (1W/1M/1Y/ALL): cap total slots at MAX_BARS so bars stay crisp and non-overlapping.
  let k = Math.max(1, Math.ceil(rawSlots / MAX_BARS));
  if (isDailyOrLonger || bars.length === 0) return k;

  // 2) Short sub-day timeframes (1H/1D): if fine intervals have ragged empty holes, step up cleanly.
  const candidates = periodMs <= 60_000 ? [1, 2, 5] : periodMs <= 900_000 ? [1, 2, 4] : [1, 2, 3];
  for (const mult of candidates) {
    if (mult < k) continue;
    const stepMs = periodMs * mult;
    const slots = Math.max(1, Math.ceil(tSpan / stepMs));
    if (slots > MAX_BARS) continue;
    const filled = countFilledBuckets(bars, tStart, stepMs, slots);
    k = mult;
    if (filled / slots >= 0.78 || slots <= 12) break;
  }
  return k;
}

function countFilledBuckets(
  bars: readonly VolumeBar[],
  tStart: number,
  stepMs: number,
  slots: number,
): number {
  const seen = new Set<number>();
  for (const b of bars) {
    if (!(b.v > 0)) continue;
    const idx = Math.min(slots - 1, Math.max(0, Math.floor((b.x0 - tStart) / stepMs)));
    seen.add(idx);
  }
  return seen.size;
}

/**
 * Re-buckets raw volume bars onto a uniform `[tStart, tEnd]` time grid:
 * - Per-interval volume (GeckoTerminal, or CoinGecko daily 1Y/ALL) sums real USD volume per bucket.
 * - Sub-day CoinGecko rolling 24h snapshots average per bucket so values are never inflated.
 */
export function bucketVolumeBars(
  bars: readonly VolumeBar[],
  tStart: number,
  tEnd: number,
  periodMs: number,
  volumeSource: ChartOverlays["volumeSource"] | null | undefined,
): VolumeBucketPlan {
  const tSpan = tEnd - tStart;
  if (bars.length === 0 || !(periodMs > 0) || !(tSpan > 0)) {
    return { bars: [], bucketCount: 0, bucketMs: 0, rollingSubDay: false };
  }

  const isDailyOrLonger = periodMs >= DAY_MS;
  const rollingSubDay = volumeSource === "coingecko" && !isDailyOrLonger;
  const k = chooseConsolidation(bars, tStart, tEnd, periodMs, isDailyOrLonger);
  const bucketMs = periodMs * k;
  const bucketCount = Math.max(1, Math.min(MAX_BARS, Math.ceil(tSpan / bucketMs)));
  const exactStep = tSpan / bucketCount;

  const sums = new Float64Array(bucketCount);
  const counts = new Uint32Array(bucketCount);
  for (const b of bars) {
    if (!(b.v > 0)) continue;
    const mid = (b.x0 + b.x1) / 2;
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((mid - tStart) / exactStep)));
    sums[idx] = (sums[idx] ?? 0) + b.v;
    counts[idx] = (counts[idx] ?? 0) + 1;
  }

  const out: BucketedVolumeBar[] = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const cnt = counts[i] ?? 0;
    if (cnt === 0) continue;
    const total = sums[i] ?? 0;
    const v = rollingSubDay ? total / cnt : total;
    if (!(v > 0)) continue;
    out.push({
      t0: tStart + i * exactStep,
      t1: tStart + (i + 1) * exactStep,
      v,
    });
  }
  return { bars: out, bucketCount, bucketMs: exactStep, rollingSubDay };
}

/**
 * TradingView-style linear volume bar height:
 * - True proportional `v / maxVol` by default so peaks & valleys read cleanly.
 * - Soft-knee P96 ceiling ONLY when a freak spike exceeds `3x` P96 (keeps median bars visible).
 * - Subtle zoomed floor ONLY for flat sub-day CoinGecko rolling-24h fallback (`max / min < 1.25`).
 */
export function volumeBarHeight(
  v: number,
  sortedPos: readonly number[],
  bandH: number,
  rollingSubDay = false,
): number {
  const maxVol = sortedPos[sortedPos.length - 1] ?? 0;
  const minVol = sortedPos[0] ?? 0;
  if (!(v > 0) || !(maxVol > 0) || !(bandH > 0)) return 0;

  if (rollingSubDay && minVol > 0 && maxVol / minVol < 1.25) {
    const floor = minVol * 0.96;
    const span = Math.max(maxVol - floor, maxVol * 0.04);
    const norm = Math.max(0, Math.min(1, (v - floor) / span));
    return Math.round((0.22 + norm * 0.68) * bandH * 10) / 10;
  }

  const p95Idx = Math.min(sortedPos.length - 2, Math.floor(sortedPos.length * 0.95));
  const p95 = sortedPos.length >= 10 && p95Idx >= 0 ? (sortedPos[p95Idx] ?? maxVol) : maxVol;
  const ratio =
    maxVol > p95 * 2.2 && p95 > 0
      ? v <= p95
        ? (v / p95) * 0.78
        : 0.78 + 0.22 * ((v - p95) / (maxVol - p95))
      : v / maxVol;
  return Math.max(MIN_BAR_H, Math.min(bandH, Math.round(ratio * bandH * 10) / 10));
}

/** Non-overlapping bar `{ x, width }` centered inside a uniform bucket slot `[slotX0, slotX1]`. */
export function volumeBarSlot(
  slotX0: number,
  slotX1: number,
  padLeft: number,
  plotW: number,
): { readonly x: number; readonly width: number } {
  const slotW = Math.max(0, slotX1 - slotX0);
  const gap = Math.max(1.2, Math.min(2.6, slotW * 0.26));
  const rawW = slotW > gap + MIN_BAR_W ? slotW - gap : Math.max(MIN_BAR_W, slotW * 0.72);
  const width = Math.round(Math.min(MAX_BAR_W, rawW) * 10) / 10;
  const centered = slotX0 + (slotW - width) / 2;
  const x = Math.round(Math.max(padLeft, Math.min(padLeft + plotW - width, centered)) * 10) / 10;
  return { x, width };
}
