/**
 * Exact parsing of vendor prices into PriceE18. JSON numbers go through their shortest
 * round-trip text (String(n)), then exact decimal math; decimal strings (GeckoTerminal sends up
 * to ~42 significant digits, spike F6) never pass through a float. Digits past 18 decimals are
 * floored. A price below 1e-12 keeps fewer than 7 significant digits and is refused.
 */
import { E18, type PriceE18, priceE18 } from "@upb/core/model/amount";

/** 1e-12 × 1e18: the smallest price we accept (design 3.1, L1). */
export const MIN_PRICE_E18 = 1_000_000n;

const DECIMAL = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const MAX_EXPONENT = 60;

export type ParsedPrice =
  | { ok: true; value: PriceE18 }
  | { ok: false; reason: "invalid" | "precision" };

/** A non-negative decimal text, scaled by 1e18 and floored; null when not a decimal. */
export function decimalToE18(text: string): bigint | null {
  const m = DECIMAL.exec(text.trim());
  if (m === null) return null;
  const whole = m[1] ?? "0";
  const fraction = m[2] ?? "";
  const exponent = m[3] === undefined ? 0 : Number.parseInt(m[3], 10);
  if (Math.abs(exponent) > MAX_EXPONENT) return null;
  // value = digits × 10^(exponent − fraction.length); scaled = value × 10^18.
  const digits = BigInt(`${whole}${fraction}`);
  const shift = exponent - fraction.length + 18;
  return shift >= 0 ? digits * 10n ** BigInt(shift) : digits / 10n ** BigInt(-shift);
}

/** A positive price from a JSON number or decimal string. */
export function parsePrice(value: unknown): ParsedPrice {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return { ok: false, reason: "invalid" };
    text = String(value);
  } else if (typeof value === "string") {
    text = value;
  } else {
    return { ok: false, reason: "invalid" };
  }
  const scaled = decimalToE18(text);
  if (scaled === null) return { ok: false, reason: "invalid" };
  if (scaled === 0n && !/[1-9]/.test(text.replace(/[eE].*$/, ""))) {
    return { ok: false, reason: "invalid" };
  }
  if (scaled < MIN_PRICE_E18) return { ok: false, reason: "precision" };
  return { ok: true, value: priceE18(scaled) };
}

/** a / b as a price (×1e18), floored; null when b is 0 or the result is below the minimum. */
export function ratioE18(a: PriceE18, b: PriceE18): PriceE18 | null {
  const value = (a * E18) / b;
  return value < MIN_PRICE_E18 ? null : priceE18(value);
}
