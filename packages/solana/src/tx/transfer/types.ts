/**
 * Shared types, constants, and address/mint helpers for withdraw transactions.
 */
import { type Address, address } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import { priorityLamports } from "@upb/core/fees";
import {
  isAddress,
  type Lamports,
  lamports,
  type MicroLamportsPerCu,
  type Mint,
  microLamportsPerCu,
  type Raw,
} from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import { WSOL_MINT } from "../../constants";
import type { AccountInfo, Ix } from "../../types";
import type { TokenProgram } from "../ata";
import { refuse } from "../refuse";

/** Wrapped-SOL mint stands for native SOL in withdraw requests. */
export const NATIVE_SOL_MINT: Mint = WSOL_MINT;

export const TRANSFER_SOL_COMPUTE_UNITS = 5_000;
export const TRANSFER_TOKEN_COMPUTE_UNITS = 80_000;
export const TRANSFER_PRICE_MICROLAMPORTS: MicroLamportsPerCu = microLamportsPerCu(10_000n);
export const SIGNATURE_FEE: Lamports = lamports(5_000n);

/** Rent-exempt minimum of a 0-byte System account (wallet). */
export const RENT_EXEMPT_EMPTY_LAMPORTS: Lamports = lamports(890_880n);
/** Upper bound on rent paid when creating a recipient token account. */
export const MAX_RECIPIENT_RENT_LAMPORTS: Lamports = lamports(2_500_000n);

/** SPL Token / Token-2022 TransferChecked instruction discriminator. */
export const SPL_TRANSFER_CHECKED = 12;

export interface WithdrawBudget {
  limit: number;
  price: MicroLamportsPerCu;
}

export interface WithdrawTokenInput {
  program: "spl-token" | "token-2022";
  decimals: number;
  /** Create the recipient's ATA idempotently (wallet pays rent). */
  createRecipientAta: boolean;
  /** When supplied, screened on-chain mint account (refuses unsupported Token-2022 extensions). */
  mintAccount?: AccountInfo | null;
  /** Rent-exempt minimum for creating the recipient ATA, when known from chain. */
  recipientRent?: Lamports;
}

export interface WithdrawInput {
  wallet: Address;
  recipient: Address;
  mint: Mint;
  amount: Raw;
  blockhash: string;
  /** null for native SOL transfer; set for SPL / Token-2022 transfer. */
  token: WithdrawTokenInput | null;
  /** Sender's current SOL balance; when supplied, enforces the exact rent-reserve check. */
  senderLamports?: Lamports;
  /** Native SOL only: allow draining sender to exactly 0 lamports after fee (closing account). */
  allowDrainToZero?: boolean;
  budget?: WithdrawBudget;
}

export interface ExpectedTransfer {
  wallet: Address;
  recipient: Address;
  mint: Mint;
  amount: Raw;
  token: {
    program: "spl-token" | "token-2022";
    tokenProgram: TokenProgram;
    decimals: number;
    sourceAta: Address;
    destinationAta: Address;
    createRecipientAta: boolean;
  } | null;
  computeUnitLimit: number;
  computeUnitPrice: MicroLamportsPerCu;
}

export interface BuiltWithdrawTx {
  /** Compiled v0 message bytes (what the wallet signs and the server stores). */
  message: Uint8Array;
  /** Unsigned v0 wire transaction (one zeroed 64-byte signature slot + message). */
  unsignedWire: Uint8Array;
  instructions: readonly Ix[];
  /** Writable accounts in deterministic order for simulateTransaction. */
  writable: readonly Address[];
  expected: ExpectedTransfer;
  networkFee: Lamports;
}

/** Validates that `value` is a 32-byte base58 address lying on the ed25519 curve. */
export function assertOnCurveAddress(value: string, reason: string): Address {
  if (!isAddress(value)) throw refuse("policy_refused", reason);
  const bytes = base58Decode(value);
  if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
    throw refuse("policy_refused", reason);
  }
  return address(value);
}

export function transferComputeUnits(isToken: boolean): number {
  return isToken ? TRANSFER_TOKEN_COMPUTE_UNITS : TRANSFER_SOL_COMPUTE_UNITS;
}

export function transferNetworkFee(isToken: boolean, budget?: WithdrawBudget): Lamports {
  const limit = budget?.limit ?? transferComputeUnits(isToken);
  const price = budget?.price ?? TRANSFER_PRICE_MICROLAMPORTS;
  return lamports(SIGNATURE_FEE + priorityLamports(limit, price));
}
