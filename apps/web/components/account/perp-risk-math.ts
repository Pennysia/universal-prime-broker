/**
 * Pure bigint Risk Desk math for open perpetual positions:
 * - Distance-to-liquidation percentage, pure-SVG bar width (0..100), and health tone
 * - Exact bigint base-size scaling for partial position closes (25% / 50% / 75% / 100%)
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import { type PerpsAccountPositionWire, parseSignedUsdE18 } from "./perps-account-api";

export type LiqHealthTone = "safe" | "warn" | "danger";

export interface LiqDistanceInfo {
  readonly distancePctText: string;
  readonly barWidth: number;
  readonly tone: LiqHealthTone;
}

export const PARTIAL_CLOSE_PCTS = [
  { label: "25%", bps: 2_500 },
  { label: "50%", bps: 5_000 },
  { label: "75%", bps: 7_500 },
  { label: "100%", bps: 10_000 },
] as const;

export const PERP_EDIT_TPSL_VENUES = new Set<string>(["pacifica", "gmtrade"]);

/** Computes distance from mark price to liquidation price in pure bigint. */
export function computeLiqDistance(pos: PerpsAccountPositionWire): LiqDistanceInfo | null {
  const mark = parseSignedUsdE18(pos.markPriceUsd);
  const liq = parseSignedUsdE18(pos.liquidationPriceUsd);
  if (mark === null || liq === null || mark <= 0n || liq <= 0n) return null;

  const diff = pos.side === "long" ? mark - liq : liq - mark;
  const distBps = diff <= 0n ? 0n : (diff * 10_000n) / mark;
  // Format bps (100 bps = 1.0%) as 1-decimal percentage string via bigint
  const tenthsPct = distBps / 10n;
  const whole = tenthsPct / 10n;
  const dec = tenthsPct % 10n;
  const distancePctText = whole >= 100n ? "99+%" : `${whole}.${dec}%`;

  const tone: LiqHealthTone = distBps < 1_000n ? "danger" : distBps < 2_000n ? "warn" : "safe";
  // Map 0%..50% buffer cleanly to 6..100 SVG bar width
  const capped = distBps > 5_000n ? 5_000n : distBps;
  const pctScaled = (capped * 100n) / 5_000n;
  // Convert 0..100 bigint to small integer for SVG bar width
  let barWidth = 0;
  for (const ch of pctScaled.toString()) barWidth = barWidth * 10 + (ch.charCodeAt(0) - 48);
  return {
    distancePctText,
    barWidth: Math.max(6, Math.min(100, barWidth)),
    tone,
  };
}

/** Scales a base-asset size string by `ratioBps` (100..10000) in pure bigint. */
export function scaleBaseSizeByBps(sizeBase: string, ratioBps: number): string | null {
  const clean = sizeBase.trim();
  if (clean === "" || ratioBps <= 0) return null;
  if (ratioBps >= 10_000) return clean;
  const parsed = parseDecimal(clean, 8, "truncate");
  if (!parsed.ok || parsed.value <= 0n) return null;
  const scaled = (parsed.value * BigInt(Math.trunc(ratioBps))) / 10_000n;
  if (scaled <= 0n) return null;
  const out = toDecimalString(scaled, 8);
  return out;
}
