/**
 * Pure bigint math for Spot Limit Orders (Jupiter Trigger) and Spot Smart Fill micro-slicing.
 * Fixed-point bigint arithmetic throughout.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { Offer } from "@upb/core/model/offer";

const PRICE_SCALE = 18;
export const SMART_FILL_IMPACT_PCT = 1.5;

/** True when a spot quote shows >= 1.5% price impact, suggesting Smart Fill micro-slicing. */
export function shouldSuggestSmartFill(offer: Offer | null): boolean {
  return (
    offer !== null &&
    offer.providerImpactPct !== null &&
    Number.isFinite(offer.providerImpactPct) &&
    offer.providerImpactPct >= SMART_FILL_IMPACT_PCT
  );
}

/** Splits `totalRaw` into `count` (2..5) exact bigint slices preserving the exact total sum. */
export function splitSwapSlices(totalRaw: bigint, count: number): readonly bigint[] {
  const n = Math.max(2, Math.min(5, Math.trunc(count)));
  if (totalRaw < BigInt(n)) return [];
  const base = totalRaw / BigInt(n);
  const rem = totalRaw % BigInt(n);
  return Array.from({ length: n }, (_, i) => (BigInt(i) < rem ? base + 1n : base));
}

/**
 * Computes exact raw `takingAmount` (buy token atomic units) for a Spot Limit order given:
 * - `side`: "buy" (paying counter token to buy base token at `targetPriceUsd`) or "sell" (selling base token for counter token)
 * - `sellRaw`: raw atomic units of the sell token
 * - `targetPriceUsd`: desired USD price of the base token
 * - `counterPriceUsd`: USD price of the counter token (defaults to "1" for USDC/USDT)
 */
export function computeLimitTakingAmount(params: {
  readonly side: "buy" | "sell";
  readonly sellRaw: bigint;
  readonly sellDecimals: number;
  readonly buyDecimals: number;
  readonly targetPriceUsd: string;
  readonly counterPriceUsd: string;
}): bigint | null {
  if (params.sellRaw <= 0n) return null;
  const target = parseDecimal(params.targetPriceUsd.trim(), PRICE_SCALE, "refuse");
  const counter = parseDecimal(params.counterPriceUsd.trim(), PRICE_SCALE, "truncate");
  if (!target.ok || target.value <= 0n || !counter.ok || counter.value <= 0n) return null;

  const sellUnit = 10n ** BigInt(params.sellDecimals);
  const buyUnit = 10n ** BigInt(params.buyDecimals);

  // Buying base token with counter token:
  //   usdValue = sellRaw * counterPrice / sellUnit
  //   buyRaw   = usdValue * buyUnit / targetPrice
  // Selling base token for counter token:
  //   usdValue = sellRaw * targetPrice / sellUnit
  //   buyRaw   = usdValue * buyUnit / counterPrice
  const numerator =
    params.side === "buy"
      ? params.sellRaw * counter.value * buyUnit
      : params.sellRaw * target.value * buyUnit;
  const denominator = params.side === "buy" ? sellUnit * target.value : sellUnit * counter.value;
  if (denominator <= 0n) return null;
  const out = numerator / denominator;
  return out > 0n ? out : null;
}

/** Formats raw atomic token units to a compact human string (up to 6 significant fraction digits). */
export function formatTokenRaw(amountRaw: bigint, decimals: number): string {
  const full = toDecimalString(amountRaw, decimals);
  const [whole = "0", frac = ""] = full.split(".");
  const maxFrac = whole.length >= 4 ? 2 : whole.length >= 2 ? 4 : 6;
  const trimmed = frac.slice(0, maxFrac).replace(/0+$/, "");
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}
