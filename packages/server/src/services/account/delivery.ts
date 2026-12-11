/**
 * Execution delivery accuracy tracker.
 *
 * Records completed order fills (quoted vs landed output in raw bigint units) and computes
 * per-provider and global delivery metrics using exact integer basis-point arithmetic.
 * Empty slices report `null` for all summary ratios and quantiles (never `0`).
 */
import { BPS_ONE, floorDiv } from "@upb/core/bps";
import type { Mint, Raw, UnixMs } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";

export const DEFAULT_MAX_DELIVERY_RECORDS = 20_000;

export interface DeliveryRecord {
  readonly quotedOutRaw: Raw;
  readonly landedOutRaw: Raw;
  readonly slippageBps: number;
  readonly provider: ProviderId;
  readonly landedAt: UnixMs;
  readonly sellMint: Mint;
  readonly buyMint: Mint;
}

export interface DeliveryMetrics {
  readonly fillCount: number;
  /**
   * Median landed-vs-quoted delta in integer basis points:
   * positive = landed more than quoted, negative = landed less than quoted.
   * Null when fillCount === 0.
   */
  readonly medianLandedVsQuotedBps: number | null;
  /**
   * 95th-percentile landed-vs-quoted delta in integer basis points (nearest rank over ascending
   * values). Null when fillCount === 0.
   */
  readonly p95LandedVsQuotedBps: number | null;
  /** Share of fills strictly beating quote (landedOutRaw > quotedOutRaw) in integer bps (0..10000). */
  readonly positiveSlippageRateBps: number | null;
  /** Share of fills meeting or beating quote (landedOutRaw >= quotedOutRaw) in integer bps (0..10000). */
  readonly beatQuoteRateBps: number | null;
  /** Display ratio in [0, 1] derived from positiveSlippageRateBps; null when fillCount === 0. */
  readonly positiveSlippageRate: number | null;
  /** Display ratio in [0, 1] derived from beatQuoteRateBps; null when fillCount === 0. */
  readonly beatQuoteRate: number | null;
}

export interface DeliverySummary {
  readonly global: DeliveryMetrics;
  readonly providers: Readonly<Record<string, DeliveryMetrics>>;
  readonly sinceMs: UnixMs | null;
}

export interface DeliverySummaryOptions {
  readonly sinceMs?: UnixMs;
  readonly provider?: ProviderId;
}

export interface DeliveryTracker {
  record(entry: DeliveryRecord): void;
  summary(options?: DeliverySummaryOptions): DeliverySummary;
  providerMetrics(provider: ProviderId, sinceMs?: UnixMs): DeliveryMetrics;
  records(): readonly DeliveryRecord[];
}

/**
 * Exact integer basis-point difference: floor((landed - quoted) * 10_000 / quoted).
 * Rounding toward -Infinity ensures positive slippage is never overstated and shortfall is
 * never understated. Returns null for non-positive quotes or negative landed amounts.
 */
export function computeLandedVsQuotedBps(
  quotedOutRaw: bigint,
  landedOutRaw: bigint,
): bigint | null {
  if (quotedOutRaw <= 0n || landedOutRaw < 0n) return null;
  return floorDiv((landedOutRaw - quotedOutRaw) * BPS_ONE, quotedOutRaw);
}

function sortAsc(values: readonly bigint[]): bigint[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function medianBigInt(sorted: readonly bigint[]): bigint | null {
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  const upper = sorted[mid] as bigint;
  if (sorted.length % 2 === 1) return upper;
  return floorDiv((sorted[mid - 1] as bigint) + upper, 2n);
}

function percentileBigInt(sorted: readonly bigint[], p: number): bigint | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p * sorted.length) / 100));
  return sorted[rank - 1] as bigint;
}

function rateBps(numerator: number, denominator: number): number {
  return Number((BigInt(numerator) * BPS_ONE) / BigInt(denominator));
}

export function computeDeliveryMetrics(entries: readonly DeliveryRecord[]): DeliveryMetrics {
  const deltas: bigint[] = [];
  let positiveCount = 0;
  let beatCount = 0;
  for (const entry of entries) {
    const bps = computeLandedVsQuotedBps(entry.quotedOutRaw, entry.landedOutRaw);
    if (bps === null) continue;
    deltas.push(bps);
    if (entry.landedOutRaw > entry.quotedOutRaw) positiveCount += 1;
    if (entry.landedOutRaw >= entry.quotedOutRaw) beatCount += 1;
  }
  const fillCount = deltas.length;
  if (fillCount === 0) {
    return {
      fillCount: 0,
      medianLandedVsQuotedBps: null,
      p95LandedVsQuotedBps: null,
      positiveSlippageRateBps: null,
      beatQuoteRateBps: null,
      positiveSlippageRate: null,
      beatQuoteRate: null,
    };
  }
  const sorted = sortAsc(deltas);
  const medianVal = medianBigInt(sorted);
  const p95Val = percentileBigInt(sorted, 95);
  const posBps = rateBps(positiveCount, fillCount);
  const beatBps = rateBps(beatCount, fillCount);
  return {
    fillCount,
    medianLandedVsQuotedBps: medianVal === null ? null : Number(medianVal),
    p95LandedVsQuotedBps: p95Val === null ? null : Number(p95Val),
    positiveSlippageRateBps: posBps,
    beatQuoteRateBps: beatBps,
    positiveSlippageRate: posBps / 10_000,
    beatQuoteRate: beatBps / 10_000,
  };
}

export function summarizeDelivery(
  entries: readonly DeliveryRecord[],
  options?: DeliverySummaryOptions,
): DeliverySummary {
  const sinceMs = options?.sinceMs ?? null;
  const filtered = entries.filter(
    (e) =>
      (sinceMs === null || e.landedAt >= sinceMs) &&
      (options?.provider === undefined || e.provider === options.provider),
  );
  const byProvider = new Map<ProviderId, DeliveryRecord[]>();
  for (const entry of filtered) {
    const list = byProvider.get(entry.provider);
    if (list !== undefined) list.push(entry);
    else byProvider.set(entry.provider, [entry]);
  }
  const providers: Record<string, DeliveryMetrics> = {};
  for (const [provider, list] of byProvider) {
    providers[provider] = computeDeliveryMetrics(list);
  }
  return {
    global: computeDeliveryMetrics(filtered),
    providers,
    sinceMs,
  };
}

export function createDeliveryTracker(options?: { maxEntries?: number }): DeliveryTracker {
  const maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_MAX_DELIVERY_RECORDS);
  const rows: DeliveryRecord[] = [];

  return {
    record(entry: DeliveryRecord): void {
      if (entry.quotedOutRaw <= 0n) {
        throw new RangeError("delivery: quotedOutRaw must be > 0");
      }
      if (entry.landedOutRaw < 0n) {
        throw new RangeError("delivery: landedOutRaw must be >= 0");
      }
      if (!Number.isInteger(entry.slippageBps) || entry.slippageBps < 0) {
        throw new RangeError("delivery: slippageBps must be a non-negative integer");
      }
      rows.push(entry);
      if (rows.length > maxEntries) {
        rows.splice(0, rows.length - maxEntries);
      }
    },

    summary(opts?: DeliverySummaryOptions): DeliverySummary {
      return summarizeDelivery(rows, opts);
    },

    providerMetrics(provider: ProviderId, sinceMs?: UnixMs): DeliveryMetrics {
      const filtered = rows.filter(
        (e) => e.provider === provider && (sinceMs === undefined || e.landedAt >= sinceMs),
      );
      return computeDeliveryMetrics(filtered);
    },

    records(): readonly DeliveryRecord[] {
      return [...rows];
    },
  };
}
