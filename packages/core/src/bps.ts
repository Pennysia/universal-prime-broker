/**
 * Exact integer math for amounts, prices and basis points. Every division names its rounding;
 * a zero divisor throws instead of producing a number.
 */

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
