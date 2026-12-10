/**
 * Exact decimal text <-> scaled bigint. Machine-supplied numbers (provider and CoinGecko
 * strings, JSON floats) enter the product here and nowhere else; no float ever touches an
 * amount or a price.
 */
import type { PriceE18 } from "./model/amount";

/** Why a decimal was refused: malformed text, or a value too small to keep at our scale. */
export type DecimalError = "invalid" | "precision";

export type DecimalResult<T> = { ok: true; value: T } | { ok: false; reason: DecimalError };

/** Digits beyond the scale: refuse unless they are zeros, or drop them (round toward zero). */
export type ExcessDigits = "refuse" | "truncate";

/** The smallest price we accept: 1e-12 quote units per whole token (design L1). */
export const MIN_PRICE_E18 = 1_000_000n as PriceE18;

const PRICE_SCALE = 18;
/** Longer text is not a number any source sends; refusing it bounds the work. */
const MAX_TEXT = 100;
const MAX_SCALE = 36;
const DECIMAL = /^(0|[1-9]\d*)(?:\.(\d+))?$/;

function checkScale(scale: number): void {
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
    throw new RangeError(`decimal: scale ${scale} outside 0..${MAX_SCALE}`);
  }
}

/**
 * Parses an unsigned decimal ("0", "12.5", "0.000012") into `value × 10^scale`. Refuses signs,
 * exponents, spaces, separators, a bare or trailing point, leading zeros, NaN and empty text.
 * Non-zero digits beyond `scale` are refused with `precision`, or dropped with `truncate`.
 */
export function parseDecimal(
  text: string,
  scale: number,
  excess: ExcessDigits = "refuse",
): DecimalResult<bigint> {
  checkScale(scale);
  if (text.length === 0 || text.length > MAX_TEXT) return { ok: false, reason: "invalid" };
  const match = DECIMAL.exec(text);
  if (match === null) return { ok: false, reason: "invalid" };
  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  const kept = fraction.slice(0, scale);
  const dropped = fraction.slice(scale);
  if (excess === "refuse" && /[1-9]/.test(dropped)) return { ok: false, reason: "precision" };
  const value = BigInt(whole + kept.padEnd(scale, "0"));
  return { ok: true, value };
}

/** The canonical decimal text of `value / 10^scale`: no exponent, no trailing zeros. */
export function toDecimalString(value: bigint, scale: number): string {
  checkScale(scale);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return fraction === "" ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/**
 * A price from exact decimal text (e.g. GeckoTerminal's up-to-42-digit strings). Digits beyond
 * 18 decimals are dropped; zero is `invalid`; anything below 1e-12 is `precision`.
 */
export function priceE18FromDecimal(text: string): DecimalResult<PriceE18> {
  const parsed = parseDecimal(text, PRICE_SCALE, "truncate");
  if (!parsed.ok) return parsed;
  if (parsed.value < MIN_PRICE_E18) {
    const zero = !/[1-9]/.test(text);
    return { ok: false, reason: zero ? "invalid" : "precision" };
  }
  return { ok: true, value: parsed.value as PriceE18 };
}

const SHORTEST = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

/**
 * Plain decimal text for a finite, non-negative float, from its shortest round-trip form
 * (`String(n)`): "1.2e-7" → "0.00000012", "1e+21" → "1000000000000000000000". Null when the
 * float is not finite or negative.
 */
export function plainDecimalFromNumber(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) return null;
  const match = SHORTEST.exec(String(n));
  if (match === null) return null;
  const digits = (match[1] ?? "") + (match[2] ?? "");
  const point = (match[1] ?? "").length + Number.parseInt(match[3] ?? "0", 10);
  let whole: string;
  let fraction: string;
  if (point <= 0) {
    whole = "0";
    fraction = "0".repeat(-point) + digits;
  } else if (point >= digits.length) {
    whole = digits + "0".repeat(point - digits.length);
    fraction = "";
  } else {
    whole = digits.slice(0, point);
    fraction = digits.slice(point);
  }
  whole = whole.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

/**
 * A price from a JSON float: the float's shortest round-trip text, made exact. This is the
 * decimal the source wrote, not the binary float's expansion. NaN, ±Infinity, negatives and
 * zero are `invalid`; anything below 1e-12 is `precision`.
 */
export function priceE18FromNumber(n: number): DecimalResult<PriceE18> {
  // Shortest round-trip text preserves order, so this float comparison is exact at the edge.
  if (n > 0 && n < 1e-12) return { ok: false, reason: "precision" };
  const text = plainDecimalFromNumber(n);
  if (text === null) return { ok: false, reason: "invalid" };
  return priceE18FromDecimal(text);
}
