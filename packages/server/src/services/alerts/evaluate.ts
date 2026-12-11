/**
 * Pure price-alert evaluation (fail closed):
 * - Compares exact `PriceE18` bigints (zero float drift).
 * - Never triggers on missing prices, unknown observation timestamps, stale prices,
 *   or timestamps skewed too far into the future (`@upb/core/observed` `usable`).
 * - Never re-triggers an alert that already has `triggeredAt !== null`.
 */
import { toDecimalString } from "@upb/core/decimal";
import type { PriceE18, UnixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS, type Observed, type SourceRef } from "@upb/core/model/observed";
import { usable } from "@upb/core/observed";
import type { PriceAlert } from "./store";

export type PriceSnapshotMap =
  | ReadonlyMap<string, Observed<PriceE18> | null>
  | Readonly<Record<string, Observed<PriceE18> | null | undefined>>;

export interface TriggeredAlert {
  readonly alert: PriceAlert;
  readonly observedPriceE18: PriceE18;
  readonly observedPriceUsd: string;
  readonly source: SourceRef;
  readonly observedAt: UnixMs;
  readonly triggeredAt: UnixMs;
}

export interface EvaluateAlertsOptions {
  /** Maximum acceptable age of an observed price in ms (default MAX_AGE_MS.shopGate = 60s). */
  readonly maxAgeMs?: number;
}

function lookupPrice(pricesByMint: PriceSnapshotMap, mint: string): Observed<PriceE18> | null {
  if (pricesByMint instanceof Map) {
    return pricesByMint.get(mint) ?? null;
  }
  const record = pricesByMint as Readonly<Record<string, Observed<PriceE18> | null | undefined>>;
  return Object.hasOwn(record, mint) ? (record[mint] ?? null) : null;
}

/**
 * Evaluates active alerts against observed prices at `now`.
 * Fails closed: any missing, undated (`observedAt === null`), or stale price is skipped.
 */
export function evaluateAlerts(
  alerts: readonly PriceAlert[],
  pricesByMint: PriceSnapshotMap,
  now: UnixMs,
  options: EvaluateAlertsOptions = {},
): TriggeredAlert[] {
  const maxAgeMs = options.maxAgeMs ?? MAX_AGE_MS.shopGate;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return [];

  const triggered: TriggeredAlert[] = [];
  for (const alert of alerts) {
    if (alert.triggeredAt !== null) continue;
    const observed = lookupPrice(pricesByMint, alert.mint);
    if (!usable(observed, now, maxAgeMs) || observed.observedAt === null) continue;

    const hit =
      alert.direction === "above"
        ? observed.value >= alert.targetPriceE18
        : observed.value <= alert.targetPriceE18;

    if (hit) {
      triggered.push({
        alert,
        observedPriceE18: observed.value,
        observedPriceUsd: toDecimalString(observed.value, 18),
        source: observed.source,
        observedAt: observed.observedAt,
        triggeredAt: now,
      });
    }
  }
  return triggered;
}
