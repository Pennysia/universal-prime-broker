/**
 * Fees as lines in the mint they are paid in, and the one netOut that ranking, offer rows,
 * receipts and the report all use.
 */
import type { Mint, Price, Raw, TokenAmount, UnixMs } from "./amount";
import type { Observed } from "./observed";

export type FeeKind = "base" | "priority" | "tip" | "account_rent" | "third_party" | "platform";

export interface FeeLine {
  kind: FeeKind;
  /** In the mint it is paid in (SOL fees as the SOL mint). */
  amount: TokenAmount;
  /** exact = read from our transaction or the landed one. */
  basis: "exact" | "estimated" | "reported";
  /** Only wallet-paid lines count toward net. */
  payer: "wallet" | "other";
  /** account_rent is shown but excluded from cost. */
  recoverable: boolean;
  /** Destination for tip and third_party; null otherwise. */
  to: string | null;
  /** True when already deducted from the quoted/delivered output (shown transparently, not subtracted twice). */
  included?: boolean | undefined;
}

export interface NetOut {
  /** What the route delivers before any fee. */
  gross: Raw;
  /** Σ wallet-paid, non-recoverable fees in the output mint; null when one could not be converted. */
  fees: Raw | null;
  /** gross − fees; null when any fee could not be converted. */
  net: Raw | null;
  /** Prices used for conversion (empty when the output mint is SOL). */
  conversion: Observed<Price>[];
}

/** Looks up a price of `base` in `quote`; null when unknown. */
export type PriceLookup = (base: Mint, quote: Mint | "usd") => Observed<Price> | null;

/** Signature of the one netOut (implemented in @upb/core/fees). */
export type NetOutFn = (
  out: TokenAmount,
  fees: readonly FeeLine[],
  prices: PriceLookup,
  now: UnixMs,
) => NetOut;
