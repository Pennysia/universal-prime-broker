/**
 * Fail-closed swap instruction isolator for Relay `steps[0].items[0].data.instructions`.
 * Discards only ComputeBudget, taker-owned ATA creates, and taker WSOL wrap/unwrap instructions;
 * refuses foreign signers, approvals, foreign transfers, unknown programs, and double swaps.
 */
import type { Address } from "@solana/kit";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { onlyTakerSigns } from "../instruction";
import { ATOMIC_SWAP_PROGRAMS } from "../v0-extract";

export type RelaySwapExtract =
  | { readonly ok: true; readonly swap: Ix }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

function isDiscardablePrelude(ix: Ix, accounts: TakerAccounts): boolean {
  if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) return true;
  if (ix.programAddress === ATA_PROGRAM) {
    const createOk = ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] ?? 2) <= 1);
    return (
      createOk &&
      ix.accounts[0]?.address === accounts.taker &&
      ix.accounts[2]?.address === accounts.taker
    );
  }
  if (ix.programAddress === SYSTEM_PROGRAM) {
    const isTransfer =
      ix.data.length === 12 &&
      ix.data[0] === 2 &&
      ix.data[1] === 0 &&
      ix.data[2] === 0 &&
      ix.data[3] === 0;
    return (
      isTransfer &&
      ix.accounts[0]?.address === accounts.taker &&
      (ix.accounts[1]?.address === accounts.source ||
        ix.accounts[1]?.address === accounts.destination)
    );
  }
  if (ix.programAddress === TOKEN_PROGRAM || ix.programAddress === TOKEN_2022_PROGRAM) {
    const tag = ix.data[0];
    if (
      tag === 17 &&
      ix.data.length === 1 &&
      (ix.accounts[0]?.address === accounts.source ||
        ix.accounts[0]?.address === accounts.destination)
    ) {
      return true;
    }
    if (
      tag === 9 &&
      ix.data.length === 1 &&
      ix.accounts[1]?.address === accounts.taker &&
      ix.accounts[2]?.address === accounts.taker
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Isolates the single allowlisted swap instruction from parsed Relay instructions.
 * Rejects foreign signers, approvals, foreign transfers, unknown programs, and double swaps.
 */
export function extractRelaySwap(
  instructions: readonly Ix[],
  accounts: TakerAccounts,
  allowedPrograms: ReadonlySet<Address> = ATOMIC_SWAP_PROGRAMS,
): RelaySwapExtract {
  let swap: Ix | null = null;
  for (const ix of instructions) {
    if (!onlyTakerSigns(ix, accounts.taker)) {
      return { ok: false, status: "invalid_response", reason: "foreign_signer" };
    }
    if (allowedPrograms.has(ix.programAddress)) {
      if (swap !== null) {
        return { ok: false, status: "invalid_response", reason: "second_swap" };
      }
      swap = ix;
    } else if (!isDiscardablePrelude(ix, accounts)) {
      return { ok: false, status: "invalid_response", reason: "unexpected_instruction" };
    }
  }
  if (swap === null) {
    return { ok: false, status: "invalid_response", reason: "missing_swap" };
  }
  const takerSigns = swap.accounts.some(
    (a) => a.address === accounts.taker && a.role.endsWith("s"),
  );
  if (!takerSigns) {
    return { ok: false, status: "invalid_response", reason: "foreign_signer" };
  }
  return { ok: true, swap };
}
