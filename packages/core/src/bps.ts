/**
 * Exact integer math for amounts, prices and basis points. Every division names its rounding;
 * a zero divisor throws instead of producing a number.
 */
import { type CentiBps, MAX_SLIPPAGE_BPS, type Raw } from "./model/amount";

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
