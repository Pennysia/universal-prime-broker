/**
 * The compute budget we set (design 3.5), from the provider's compute hint and one
 * getRecentPrioritizationFees sample taken at build time:
 * - limit: ⌈hint × 1.3⌉, or 600,000 without a usable hint; never above 1,400,000;
 * - price: the sample's median (nearest rank), at least 1,000 µL/CU, and at most what keeps
 *   ⌈limit × price / 10^6⌉ within the 0.001 SOL priority cap.
 * The provider's own compute-budget instructions are never used.
 */
import {
  MAX_COMPUTE_UNIT_LIMIT,
  MAX_PRIORITY_LAMPORTS,
  MICRO_LAMPORTS_PER_LAMPORT,
  MIN_COMPUTE_UNIT_PRICE,
  priorityLamports,
} from "@upb/core/fees";
import { type Lamports, type MicroLamportsPerCu, microLamportsPerCu } from "@upb/core/model/amount";

export const DEFAULT_COMPUTE_UNIT_LIMIT = 600_000;
/** Headroom over the provider's hint, as a fraction: 13 / 10. */
const HEADROOM_NUM = 13n;
const HEADROOM_DEN = 10n;

export interface ComputeBudget {
  limit: number;
  price: MicroLamportsPerCu;
  /** ⌈limit × price / 10^6⌉, what the runtime charges; ≤ MAX_PRIORITY_LAMPORTS. */
  priority: Lamports;
}

export function computeUnitLimit(cuHint: number | null): number {
  if (cuHint === null || !Number.isSafeInteger(cuHint) || cuHint <= 0) {
    return DEFAULT_COMPUTE_UNIT_LIMIT;
  }
  const padded = (BigInt(cuHint) * HEADROOM_NUM + HEADROOM_DEN - 1n) / HEADROOM_DEN;
  if (padded >= BigInt(MAX_COMPUTE_UNIT_LIMIT)) return MAX_COMPUTE_UNIT_LIMIT;
  return Number(padded);
}

/** The highest price whose priority fee at `limit` stays within the cap. */
export function maxComputeUnitPrice(limit: number): MicroLamportsPerCu {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new RangeError("limit must be > 0");
  return microLamportsPerCu((MAX_PRIORITY_LAMPORTS * MICRO_LAMPORTS_PER_LAMPORT) / BigInt(limit));
}

/** Median by nearest rank (the ⌈n/2⌉-th smallest); null for an empty sample. */
export function median(samples: readonly bigint[]): bigint | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.ceil(sorted.length / 2) - 1] ?? null;
}

export function computeUnitPrice(samples: readonly bigint[], limit: number): MicroLamportsPerCu {
  if (samples.some((s) => s < 0n)) throw new RangeError("negative fee sample");
  const cap = maxComputeUnitPrice(limit);
  let price = median(samples) ?? 0n;
  if (price < MIN_COMPUTE_UNIT_PRICE) price = MIN_COMPUTE_UNIT_PRICE;
  if (price > cap) price = cap;
  return microLamportsPerCu(price);
}

export function computeBudget(cuHint: number | null, samples: readonly bigint[]): ComputeBudget {
  const limit = computeUnitLimit(cuHint);
  const price = computeUnitPrice(samples, limit);
  return { limit, price, priority: priorityLamports(limit, price) };
}
