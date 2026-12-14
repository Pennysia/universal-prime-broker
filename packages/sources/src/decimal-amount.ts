/**
 * Pure bigint decimal string helpers for swap providers whose REST APIs exchange human-unit
 * decimal amounts (e.g. Rubic, RocketX). Floors sub-base-unit digits so outputs are never
 * overstated.
 */
import { type Raw, raw } from "@upb/core/model/amount";

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** Formats a non-negative base-unit bigint as a trimmed decimal string (e.g. 100_000_000n, 9 -> "0.1"). */
export function rawToDecimalString(amount: bigint, decimals: number): string {
  if (amount < 0n || !Number.isInteger(decimals) || decimals < 0) {
    throw new RangeError("invalid raw amount or decimals");
  }
  if (decimals === 0) return amount.toString();
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const frac = (amount % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

/** Parses a positive/zero decimal string or finite JSON number into floored base-unit Raw. */
export function decimalToRaw(value: unknown, decimals: number): Raw | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  let text: string;
  if (typeof value === "string") {
    text = value.trim();
  } else if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    text = value.toString();
  } else {
    return null;
  }
  const m = DECIMAL_RE.exec(text);
  if (m === null) return null;
  const wholePart = m[1] ?? "0";
  const fracPart = m[2] ?? "";
  const exp = m[3] !== undefined ? Number.parseInt(m[3], 10) : 0;
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 36) return null;

  const digits = `${wholePart}${fracPart}`.replace(/^0+/, "");
  if (digits.length === 0) return raw(0n);
  const shift = decimals + exp - fracPart.length;
  if (shift >= 0) {
    return raw(BigInt(digits) * 10n ** BigInt(shift));
  }
  const cut = -shift;
  if (cut >= digits.length) return raw(0n);
  return raw(BigInt(digits.slice(0, digits.length - cut)));
}

/** Pure bigint bps -> percent string (e.g. 50 -> "0.5", 100 -> "1"). */
export function bpsToPercentString(bps: number): string {
  const n = BigInt(Math.max(0, Math.trunc(bps)));
  const whole = n / 100n;
  const frac = (n % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}
