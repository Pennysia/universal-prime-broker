/**
 * Display formatting, shared by server logs and the web. Amounts stay bigint until here; this is
 * the only core file where a bigint may become a `number`, and only for plot geometry. Unknown
 * values print as "—".
 */
import type { CentiBps, Price, UsdE18 } from "./model/amount";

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

/** n / d rounded half away from zero (d > 0). */
function roundHalfAway(n: bigint, d: bigint): bigint {
  const q = ((n < 0n ? -n : n) * 2n + d) / (2n * d);
  return n < 0n ? -q : q;
}

/** Fixed-point text of `value / 10^places` with exactly `places` decimals and separators. */
function fixed(value: bigint, places: number): string {
  const sign = value < 0n ? MINUS : "";
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, "0");
  const whole = groupThousands(digits.slice(0, digits.length - places));
  return places === 0 ? sign + whole : `${sign}${whole}.${digits.slice(digits.length - places)}`;
}

const E16 = 10n ** 16n;

/**
 * US dollars: cents from $0.005 up ("$1,234.56", "−$3.10", rounded half away from zero);
 * below, three significant digits ("$0.00456", "$0.0₄123"); "—" when unknown.
 */
export function formatUsd(usd: UsdE18 | null): string {
  if (usd === null) return DASH;
  const sign = usd < 0n ? MINUS : "";
  const abs = usd < 0n ? -usd : usd;
  if (abs === 0n || abs * 2n >= E16) return `${sign}$${fixed(roundHalfAway(abs, E16), 2)}`;
  return `${sign}$${formatScaled(abs, 18, 3)}`;
}

/**
 * A price: "$150.253" for USD prices, "0.0₄123 USDC" with the quote symbol, the bare number
 * without one; 6 significant digits, truncated; "—" when unknown.
 */
export function formatPrice(price: Price | null, quoteSymbol: string | null = null): string {
  if (price === null) return DASH;
  const number = formatScaled(price.value, 18);
  if (price.quote === "usd") return `$${number}`;
  return quoteSymbol === null ? number : `${number} ${quoteSymbol}`;
}

/**
 * Centi-bps as "8.3 bps" below 100 bps and "4.10 %" from there (rounded half away from
 * zero); positive = worse for the user; "—" when unknown.
 */
export function formatBps(value: CentiBps | null): string {
  if (value === null) return DASH;
  const tenths = roundHalfAway(value, 10n);
  if (tenths < 1000n && tenths > -1000n) return `${fixed(tenths, 1)} bps`;
  return `${fixed(roundHalfAway(value, 100n), 2)} %`;
}

/**
 * An age: "14 s" up to 2 minutes, then "3 min", then "5 h". `upper` marks an upper bound
 * ("≤ 64 s") and rounds up; an exact age rounds down. Negative ages (clock skew) print as 0;
 * unknown or non-finite as "—".
 */
export function formatAge(ageMs: number | null, bound: "exact" | "upper" = "exact"): string {
  if (ageMs === null || !Number.isFinite(ageMs)) return DASH;
  const round = bound === "upper" ? Math.ceil : Math.floor;
  const ms = Math.max(0, ageMs);
  const prefix = bound === "upper" ? "≤ " : "";
  const seconds = round(ms / 1000);
  if (seconds < 120) return `${prefix}${seconds} s`;
  const minutes = round(ms / 60_000);
  if (minutes < 120) return `${prefix}${minutes} min`;
  return `${prefix}${groupThousands(String(round(ms / 3_600_000)))} h`;
}

/**
 * The one bigint → number conversion in core, for SVG geometry only: centi-bps as bps. Never
 * used for a value a user reads.
 */
export function toPlotNumber(value: CentiBps): number {
  return Number(value) / 100;
}

/**
 * Display-edge USD valuation of a raw bigint token amount against a live USD spot price.
 * Never used for order math; missing or non-finite inputs stay null.
 */
export function rawToUsd(raw: bigint, decimals: number, priceUsd: number | null): number | null {
  if (priceUsd === null || !Number.isFinite(priceUsd) || raw < 0n) return null;
  if (raw === 0n) return 0;
  const divisor = 10n ** BigInt(decimals);
  const whole = raw / divisor;
  const frac = raw % divisor;
  const ui = Number(whole) + Number(frac) / Number(divisor);
  const usd = ui * priceUsd;
  return Number.isFinite(usd) ? usd : null;
}
