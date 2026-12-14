/**
 * Orders: the build ticket the wallet signs, the order's states, and the read-only view.
 * Amounts are bigint here; the wire contract writes them as decimal strings.
 */
import type { TokenAmount, UnixMs, Wallet } from "./amount";
import type { FeeLine } from "./fees";
import type { ProviderId } from "./offer";
import type { FillRow } from "./report";

export type OrderState = "built" | "submitting" | "submitted" | "landed" | "failed" | "expired";

export type FailureReason =
  /** Our re-check of the signed bytes refused them: nothing was sent. */
  | "refused_before_send"
  /** The Lighthouse output guard stopped a fill below the minimum. */
  | "min_not_met"
  | "insufficient_funds"
  | "chain_error"
  | "send_refused"
  /** An on-chain intent escrow closed without delivering the signed minimum (cancelled/refunded). */
  | "escrow_cancelled";

/** Lifecycle phase of an async on-chain intent escrow once its creation transaction lands. */
export type EscrowPhase = "awaiting_fill" | "filled" | "cancelled" | "expired_in_escrow";

/** Settlement metadata for async on-chain escrow intent orders (omitted for atomic swaps). */
export interface OrderSettlement {
  kind: "escrow";
  escrowAccount: string;
  orderHash: string;
  /** Auction deadline (UnixMs); funds stay safe in escrow until filled or cancelled. */
  auctionExpiresAt: UnixMs;
  phase?: EscrowPhase | undefined;
  /** Resolver fill or cancellation transaction signature once the escrow closes. */
  fillSignature?: string | null | undefined;
}

export type CheckId =
  | "built_by_us"
  | "grammar"
  | "swap_allowed"
  | "output_guard"
  | "input_guard"
  | "simulated_delivery"
  | "delivery_in_guard"
  | "no_approvals"
  | "other_accounts_unchanged"
  | "sol_spend";

/** An amount a check names, in raw units of its mint (SOL amounts as the SOL mint, lamports). */
export interface CheckAmount {
  /** What the amount is, e.g. "At least" or "Delivered". */
  label: string;
  amount: TokenAmount;
}

/**
 * A check that passed; a failed check is an error, never a ticket. `detail` is text without
 * numbers; every amount travels structured, so the web shows it with the token's decimals and
 * symbol.
 */
export interface Check {
  id: CheckId;
  ok: true;
  detail: string;
  amounts: CheckAmount[];
}

export interface OrderTerms {
  sell: TokenAmount;
  minOut: TokenAmount;
  /** The simulated delivery of the exact bytes the wallet signs; at least `minOut`. */
  expectedOut: TokenAmount;
  fees: FeeLine[];
}

export interface BuildTicket {
  /** 128-bit random, base64url. */
  orderId: string;
  /** base64 v0 transaction with one empty signature slot (the wallet's). */
  transaction: string;
  offerId: string;
  provider: ProviderId;
  terms: OrderTerms;
  checks: Check[];
  /** blockhashFetchedAt + 45 s. */
  expiresAt: UnixMs;
  lastValidBlockHeight: bigint;
  /** Present only for async on-chain escrow intent swaps (omitted for atomic swaps). */
  settlement?: OrderSettlement | undefined;
}

export interface Receipt {
  orderId: string;
  /** Built by the same function as the order's report row. */
  row: FillRow;
}

/** Read-only view of an order; reading it never writes and never calls the chain. */
export interface OrderView {
  orderId: string;
  state: OrderState;
  taker: Wallet;
  provider: ProviderId;
  offerId: string;
  terms: OrderTerms;
  checks: Check[];
  signature: string | null;
  failure: FailureReason | null;
  createdAt: UnixMs;
  submittedAt: UnixMs | null;
  settledAt: UnixMs | null;
  expiresAt: UnixMs;
  /** Present once landed; its fill-time reference may still be "pending". */
  receipt: Receipt | null;
  /** Present only for async on-chain escrow intent swaps (omitted for atomic swaps). */
  settlement?: OrderSettlement | undefined;
}

/** Built after this many ms from the blockhash fetch, a ticket is no longer signable. */
export const TICKET_TTL_MS = 45_000;
