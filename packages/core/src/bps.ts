/**
 * Exact integer math for amounts, prices and basis points. Every division names its rounding;
 * a zero divisor throws instead of producing a number.
 */
import { MIN_PRICE_E18 } from "./decimal";
import {
  type CentiBps,
  decimals as checkDecimals,
  E18,
  MAX_SLIPPAGE_BPS,
  type Mint,
  type Price,
  type PriceE18,
  type Raw,
  type TokenAmount,
  U64_MAX,
  type UsdE18,
} from "./model/amount";

/** 100 % in basis points. */
export const BPS_ONE = 10_000n;
/** 100 % in centi-bps (1/100 bp). */
export const CENTI_BPS_ONE = 1_000_000n;

/** Rounding of an integer division: toward −∞ or toward +∞. */
export type Rounding = "floor" | "ceil";

function checkDivisor(d: bigint): void {
  if (d === 0n) throw new RangeError("division by zero");
}

/** ⌊n / d⌋ for any signs. */
export function floorDiv(n: bigint, d: bigint): bigint {
  checkDivisor(d);
  const q = n / d;
  return n % d !== 0n && n < 0n !== d < 0n ? q - 1n : q;
}

/** ⌈n / d⌉ for any signs. */
export function ceilDiv(n: bigint, d: bigint): bigint {
  checkDivisor(d);
  const q = n / d;
  return n % d !== 0n && n < 0n === d < 0n ? q + 1n : q;
}

/** n / d with the given rounding. */
export function divide(n: bigint, d: bigint, rounding: Rounding): bigint {
  return rounding === "floor" ? floorDiv(n, d) : ceilDiv(n, d);
}

/** a × b / c with one rounding at the end (the product is exact: bigint never overflows). */
export function mulDiv(a: bigint, b: bigint, c: bigint, rounding: Rounding): bigint {
  return divide(a * b, c, rounding);
}

/**
 * The minimum the user signs: `out × (10,000 − bps) / 10,000`, rounded down so the floor never
 * exceeds what the slippage allows. `bps` is an integer in 0..MAX_SLIPPAGE_BPS.
 */
export function floorAfterSlippage(out: Raw, bps: number): Raw {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_SLIPPAGE_BPS) {
    throw new RangeError(`slippage ${bps} bps outside 0..${MAX_SLIPPAGE_BPS}`);
  }
  return mulDiv(out, BPS_ONE - BigInt(bps), BPS_ONE, "floor") as Raw;
}

/**
 * How much worse `actual` is than `reference`, in centi-bps: `(reference − actual) × 1e6 /
 * reference`. Positive = worse for the user. Rounded toward worse (up), so a cost is never
 * understated and a gain never overstated. Null when there is no positive reference.
 */
export function diffCentiBps(actual: bigint, reference: bigint): CentiBps | null {
  if (reference <= 0n) return null;
  return ceilDiv((reference - actual) * CENTI_BPS_ONE, reference) as CentiBps;
}

/** An amount of a mint that may be negative: a difference of two raw amounts. */
export interface SignedAmount {
  mint: Mint;
  raw: bigint;
}

function pow10(decimals: number): bigint {
  return 10n ** BigInt(checkDecimals(decimals));
}

function toRaw(mint: Mint, value: bigint): TokenAmount | null {
  return value < 0n || value > U64_MAX ? null : { mint, raw: value as Raw };
}

function unitError(what: string): RangeError {
  return new RangeError(`unit mismatch: ${what}`);
}

/**
 * Converts `amount` (of `price.base`) into `price.quote` at `price`, with one rounding. Throws
 * when the price is not for this mint or is in USD (use rawToUsd); null when the result does
 * not fit in u64.
 */
export function convert(
  amount: TokenAmount,
  fromDecimals: number,
  price: Price,
  toDecimals: number,
  rounding: Rounding,
): TokenAmount | null {
  if (price.base !== amount.mint) throw unitError(`price of ${price.base} for ${amount.mint}`);
  if (price.quote === "usd") throw unitError("convert needs a token quote; use rawToUsd");
  const out = mulDiv(
    amount.raw * pow10(toDecimals),
    price.value,
    pow10(fromDecimals) * E18,
    rounding,
  );
  return toRaw(price.quote, out);
}

/** The USD value of a (possibly negative) amount at a USD price of that mint. */
export function rawToUsd(
  amount: SignedAmount,
  decimals: number,
  price: Price,
  rounding: Rounding,
): UsdE18 {
  if (price.base !== amount.mint) throw unitError(`price of ${price.base} for ${amount.mint}`);
  if (price.quote !== "usd") throw unitError("rawToUsd needs a USD price");
  return mulDiv(amount.raw, price.value, pow10(decimals), rounding) as UsdE18;
}

/** The raw amount of `price.base` worth `usd`; null when negative or above u64. */
export function usdToRaw(
  usd: UsdE18,
  decimals: number,
  price: Price,
  rounding: Rounding,
): TokenAmount | null {
  if (price.quote !== "usd") throw unitError("usdToRaw needs a USD price");
  return toRaw(price.base, mulDiv(usd, pow10(decimals), price.value, rounding));
}

/**
 * `base` in units of `quote` from two USD prices (base/usd ÷ quote/usd). Null when the result
 * is below the smallest price we accept (1e-12).
 */
export function crossPrice(base: Price, quote: Price, rounding: Rounding): Price | null {
  if (base.quote !== "usd" || quote.quote !== "usd") throw unitError("crossPrice needs USD legs");
  const value = mulDiv(base.value, E18, quote.value, rounding);
  if (value < MIN_PRICE_E18) return null;
  return { value: value as PriceE18, base: base.base, quote: quote.base };
}
