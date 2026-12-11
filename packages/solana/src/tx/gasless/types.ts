/**
 * Gasless (Kora fee-payer sponsorship) configuration, quote and budget types.
 * Every lamport and token amount is bigint end-to-end (Hard Rule 7).
 */
import type { Address } from "@solana/kit";
import { type Mint, mint, type UnixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";
import type { ResolvedTable } from "../compile";

/** Mainnet USDC mint (SPL Token, 6 decimals). */
export const USDC_MINT: Mint = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export interface GaslessConfig {
  readonly enabled: boolean;
  readonly koraUrl: string;
  /** Optional API key for the Kora RPC node; held as Secret so it is never logged. */
  readonly koraApiKey?: Secret | null;
  /** Sponsored fee payer public key (must be accountKeys[0]). */
  readonly feePayerAddress: Address;
  /** Owner of the USDC ATA receiving fee repayments. */
  readonly feePaymentOwner: Address;
  /** Token mint used for repayment (defaults to mainnet USDC). */
  readonly repaymentMint?: Mint;
  /** Maximum repayment token amount (raw units, bigint). */
  readonly maxFeeRaw: bigint;
  /** Maximum lamports the fee payer may spend on a single transaction. */
  readonly maxLamports: bigint;
  /** Global daily lamport sponsorship ceiling across all wallets. */
  readonly dailyLamports: bigint;
  /** Per-wallet daily lamport sponsorship ceiling. */
  readonly perWalletDailyLamports: bigint;
}

export interface GaslessQuote {
  readonly feePayer: Address;
  readonly repaymentMint: Mint;
  readonly repaymentAta: Address;
  readonly feeRaw: bigint;
  readonly estimatedLamports: bigint;
  readonly quotedAt: UnixMs;
  readonly expiresAt: UnixMs;
}

export interface GaslessBudgetState {
  readonly dayKey: string;
  readonly globalSpentLamports: bigint;
  readonly globalRemainingLamports: bigint;
  readonly dailyLimitLamports: bigint;
  readonly walletCount: number;
}

export interface ExpectedRepayment {
  readonly wallet: Address;
  /** Expected USDC ATA belonging to config.feePaymentOwner (independently re-derived by policy). */
  readonly repaymentAta: Address;
  /** Upper bound for this transaction's repayment (must also be <= config.maxFeeRaw). */
  readonly maxRepaymentRaw: bigint;
  /** Optional exact repayment amount required for this transaction. */
  readonly exactRepaymentRaw?: bigint;
  /** Optional resolved lookup tables for v0 transactions. */
  readonly tables?: readonly ResolvedTable[];
  /** Optional allowlist of additional non-system/non-token programs (e.g. swap routers). */
  readonly allowedPrograms?: readonly Address[];
  /** Maximum ATA creation rent lamports fee payer is explicitly authorized to fund (default 0n). */
  readonly authorizedRentLamports?: bigint;
}

export type GaslessPolicyReason =
  | "gasless_disabled"
  | "invalid_config"
  | "malformed_transaction"
  | "non_canonical_message"
  | "fee_payer_mismatch"
  | "fee_payer_is_wallet"
  | "unexpected_signers"
  | "fee_payer_in_lookup_table"
  | "fee_payer_drain"
  | "fee_payer_writable_account"
  | "fee_payer_in_program_ix"
  | "unauthorized_fee_payer_rent"
  | "unauthorized_delegate"
  | "unauthorized_authority_change"
  | "unauthorized_close_authority"
  | "disallowed_program"
  | "invalid_repayment_destination"
  | "wrong_repayment_destination"
  | "missing_repayment"
  | "duplicate_repayment"
  | "invalid_repayment_amount"
  | "repayment_exceeds_max_fee"
  | "repayment_exceeds_expected"
  | "repayment_amount_mismatch"
  | "lamports_exceed_cap";

export type GaslessPolicyResult =
  | {
      readonly ok: true;
      readonly feePayer: Address;
      readonly wallet: Address;
      readonly repaymentDestination: Address;
      readonly repaymentRaw: bigint;
      readonly estimatedLamports: bigint;
    }
  | {
      readonly ok: false;
      readonly reason: GaslessPolicyReason;
      readonly detail: string;
    };
