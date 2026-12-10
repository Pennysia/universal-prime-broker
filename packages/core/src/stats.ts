/**
 * Summary statistics over centi-bps, in bigint. An empty set has no statistic: null, never 0.
 * Where a division is needed it rounds toward "worse for the user" (up), like diffCentiBps.
 */
import { ceilDiv } from "./bps";
import type { CentiBps } from "./model/amount";

function sorted(values: readonly CentiBps[]): CentiBps[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The middle value; for an even count the mean of the two middle values, rounded up. */
export function median(values: readonly CentiBps[]): CentiBps | null {
  if (values.length === 0) return null;
  const s = sorted(values);
  const mid = s.length >> 1;
  const upper = s[mid] as CentiBps;
  if (s.length % 2 === 1) return upper;
  return ceilDiv((s[mid - 1] as CentiBps) + upper, 2n) as CentiBps;
}

/** Nearest-rank percentile, `p` an integer 0..100 (0 = the minimum, 100 = the maximum). */
export function percentile(values: readonly CentiBps[], p: number): CentiBps | null {
  if (!Number.isInteger(p) || p < 0 || p > 100) throw new RangeError(`percentile ${p}`);
  if (values.length === 0) return null;
  const s = sorted(values);
  const rank = Math.max(1, Math.ceil((p * s.length) / 100));
  return s[rank - 1] as CentiBps;
}

export interface Weighted {
  value: CentiBps;
  /** ≥ 0, e.g. the fill's notional in USD × 1e18. */
  weight: bigint;
}

/** Σ value × weight / Σ weight, rounded up; null when there is no weight at all. */
export function weightedMean(items: readonly Weighted[]): CentiBps | null {
  let sum = 0n;
  let total = 0n;
  for (const { value, weight } of items) {
    if (weight < 0n) throw new RangeError("weights must be ≥ 0");
    sum += value * weight;
    total += weight;
  }
  return total === 0n ? null : (ceilDiv(sum, total) as CentiBps);
}
