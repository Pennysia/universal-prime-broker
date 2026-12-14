/**
 * Fail-closed swap instruction isolator for Relay `steps[0].items[0].data.instructions`.
 * Discards only ComputeBudget, taker-owned ATA creates, taker WSOL wrap/unwrap, readonly Memo,
 * and 0-lamport no-op transfers; extracts at most one bounded (<= 1.00%) protocol fee transfer
 * plus the single allowlisted swap instruction.
 */
import { type Address, address } from "@solana/kit";
import type { Ix, ProtocolFeeTransfer } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { onlyTakerSigns } from "../instruction";
import {
  isDiscardablePrelude,
  isReadonlyDiscardable,
  matchProtocolFeeIx,
  type ProtocolFeeExpect,
} from "../protocol-fee-extract";
import { ATOMIC_SWAP_PROGRAMS } from "../v0-extract";

export const SPL_MEMO_PROGRAM: Address = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const RELAY_READONLY_DISCARD: ReadonlySet<Address> = new Set([SPL_MEMO_PROGRAM]);

export type RelaySwapExtract =
  | { readonly ok: true; readonly swap: Ix; readonly protocolFee?: ProtocolFeeTransfer }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

/**
 * Isolates the single allowlisted swap instruction (and optional bounded protocol fee transfer)
 * from parsed Relay instructions. Rejects foreign signers, approvals, unknown programs, and
 * any fee transfer exceeding the quoted/1% cap.
 */
export function extractRelaySwap(
  instructions: readonly Ix[],
  accounts: TakerAccounts,
  allowedPrograms: ReadonlySet<Address> = ATOMIC_SWAP_PROGRAMS,
  feeExpect?: ProtocolFeeExpect,
): RelaySwapExtract {
  let swap: Ix | null = null;
  let protocolFee: ProtocolFeeTransfer | null = null;
  for (const ix of instructions) {
    if (!onlyTakerSigns(ix, accounts.taker)) {
      return { ok: false, status: "invalid_response", reason: "foreign_signer" };
    }
    if (allowedPrograms.has(ix.programAddress)) {
      if (swap !== null) {
        return { ok: false, status: "invalid_response", reason: "second_swap" };
      }
      swap = ix;
      continue;
    }
    if (isDiscardablePrelude(ix, accounts)) continue;
    if (isReadonlyDiscardable(ix, RELAY_READONLY_DISCARD)) continue;
    if (feeExpect !== undefined) {
      const matched = matchProtocolFeeIx(ix, accounts, feeExpect);
      if (matched === "zero_noop") continue;
      if (matched !== null) {
        if (protocolFee !== null) {
          return { ok: false, status: "invalid_response", reason: "second_protocol_fee" };
        }
        protocolFee = matched;
        continue;
      }
    }
    return { ok: false, status: "invalid_response", reason: "unexpected_instruction" };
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
  return {
    ok: true,
    swap,
    ...(protocolFee !== null ? { protocolFee } : {}),
  };
}
