/**
 * What a person types into an amount field, turned into a raw amount without a float. Commas
 * are accepted only as thousands separators in their right places ("1,000.5"), so "1,5" is not
 * silently read as 15 or 1.5.
 */
import { decimals as checkDecimals, type Raw, U64_MAX } from "./model/amount";

export type AmountInputError = "empty" | "invalid" | "too_many_decimals" | "too_large";

export type AmountInput = { ok: true; raw: Raw } | { ok: false; reason: AmountInputError };

const MAX_TEXT = 64;
const AMOUNT = /^(\d*|\d{1,3}(?:,\d{3})+)(?:\.(\d*))?$/;

/** Parses "1,234.5", ".5", "1." or "007" at `decimals` (0..18) into a raw amount ≤ u64. */
export function parseAmountInput(text: string, decimals: number): AmountInput {
  checkDecimals(decimals);
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (trimmed.length > MAX_TEXT) return { ok: false, reason: "invalid" };
  const match = AMOUNT.exec(trimmed);
  if (match === null) return { ok: false, reason: "invalid" };
  const whole = (match[1] ?? "").replaceAll(",", "");
  const fraction = match[2] ?? "";
  if (whole === "" && fraction === "") return { ok: false, reason: "invalid" };
  if (/[1-9]/.test(fraction.slice(decimals))) return { ok: false, reason: "too_many_decimals" };
  const value = BigInt((whole || "0") + fraction.slice(0, decimals).padEnd(decimals, "0"));
  if (value > U64_MAX) return { ok: false, reason: "too_large" };
  return { ok: true, raw: value as Raw };
}
