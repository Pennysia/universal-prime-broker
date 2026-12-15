/**
 * Verified Fill Reliability formatting helpers for `/providers` and `/explore?tab=providers`.
 * Reads `/api/v1/delivery` metrics and fails closed to `"No fills yet"` / `—` whenever
 * `fillCount === 0` or metrics are absent — never renders `0%`.
 */
import { DASH, groupThousands, MINUS } from "@upb/core/format";

export interface ProviderDeliveryMetrics {
  readonly fillCount: number;
  readonly medianLandedVsQuotedBps: number | null;
  readonly p95LandedVsQuotedBps?: number | null;
  readonly positiveSlippageRateBps?: number | null;
  readonly beatQuoteRateBps: number | null;
  readonly positiveSlippageRate?: number | null;
  readonly beatQuoteRate: number | null;
}

export interface ProviderDeliverySummary {
  readonly global: ProviderDeliveryMetrics;
  readonly providers: Readonly<Record<string, ProviderDeliveryMetrics>>;
  readonly sinceMs: number | null;
}

export interface ReliabilityView {
  readonly hasFills: boolean;
  readonly fillCount: number;
  readonly fillsLabel: string;
  readonly medianLabel: string;
  readonly beatRateLabel: string;
  readonly medianTone: "positive" | "negative" | "neutral";
}

export function formatDeliveryBps(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return DASH;
  const n = Math.trunc(bps);
  if (n > 0) return `+${groupThousands(String(n))} bps`;
  if (n < 0) return `${MINUS}${groupThousands(String(Math.abs(n)))} bps`;
  return "0 bps";
}

export function formatDeliveryBeatRate(
  metrics: ProviderDeliveryMetrics | null | undefined,
): string {
  if (metrics == null || metrics.fillCount <= 0) return DASH;
  const bps = metrics.beatQuoteRateBps;
  if (bps !== null && Number.isInteger(bps) && bps >= 0 && bps <= 10_000) {
    const tenths = (BigInt(bps) * 10n + 50n) / 100n;
    return `${(tenths / 10n).toString()}.${(tenths % 10n).toString()}%`;
  }
  const ratio = metrics.beatQuoteRate;
  if (ratio !== null && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1) {
    return `${(ratio * 100).toFixed(1)}%`;
  }
  return DASH;
}

export function reliabilityOf(
  metrics: ProviderDeliveryMetrics | null | undefined,
): ReliabilityView {
  if (metrics == null || !Number.isFinite(metrics.fillCount) || metrics.fillCount <= 0) {
    return {
      hasFills: false,
      fillCount: 0,
      fillsLabel: "No fills yet",
      medianLabel: DASH,
      beatRateLabel: DASH,
      medianTone: "neutral",
    };
  }
  const count = Math.trunc(metrics.fillCount);
  const bps = metrics.medianLandedVsQuotedBps;
  const medianTone: ReliabilityView["medianTone"] =
    bps === null || !Number.isFinite(bps) || bps === 0
      ? "neutral"
      : bps > 0
        ? "positive"
        : "negative";
  return {
    hasFills: true,
    fillCount: count,
    fillsLabel: `${groupThousands(String(count))} ${count === 1 ? "fill" : "fills"}`,
    medianLabel: formatDeliveryBps(bps),
    beatRateLabel: formatDeliveryBeatRate(metrics),
    medianTone,
  };
}
