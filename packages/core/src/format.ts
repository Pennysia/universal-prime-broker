/**
 * Display formatting, shared by server logs and the web. Amounts stay bigint until here; this is
 * the only core file where a bigint may become a `number`, and only for plot geometry. Unknown
 * values print as "—".
 */

export const DASH = "—";
export const MINUS = "−";
const SUBSCRIPT_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
/** Significant digits shown for amounts and prices. */
const SIGNIFICANT = 6;
/** From this many leading fraction zeros on, they are written as 0.0₄123. */
const SUBSCRIPT_FROM = 4;

function subscript(n: number): string {
  return Array.from(String(n), (d) => SUBSCRIPT_DIGITS[d.charCodeAt(0) - 48] ?? "").join("");
}

/** "1234567" → "1,234,567". */
export function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * `value / 10^scale` as display text, truncated toward zero: thousands separators, at most
 * `significant` significant digits in the fraction (whole digits are never dropped), and
 * leading fraction zeros as a subscript count once there are four or more.
 */
export function formatScaled(value: bigint, scale: number, significant = SIGNIFICANT): string {
  if (!Number.isInteger(scale) || scale < 0) throw new RangeError(`format: bad scale ${scale}`);
  const sign = value < 0n ? MINUS : "";
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  if (whole !== "0") {
    const kept = fraction.slice(0, Math.max(0, significant - whole.length)).replace(/0+$/, "");
    return sign + groupThousands(whole) + (kept === "" ? "" : `.${kept}`);
  }
  const zeros = fraction.length - fraction.replace(/^0+/, "").length;
  const kept = fraction.slice(zeros, zeros + significant).replace(/0+$/, "");
  if (kept === "") return "0";
  const lead = zeros >= SUBSCRIPT_FROM ? `0${subscript(zeros)}` : "0".repeat(zeros);
  return `${sign}0.${lead}${kept}`;
}

/** A raw token amount in whole tokens: "1,234.56", "0.0₆123", "—" when unknown. */
export function formatAmount(raw: bigint | null, decimals: number): string {
  return raw === null ? DASH : formatScaled(raw, decimals);
}
