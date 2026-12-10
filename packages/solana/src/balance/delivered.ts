/**
 * deliveredBySwap: the one delivery function (design 2.1 #3, 3.5), used for simulations, landed
 * transactions and the report alike. What the swap delivered to the wallet in `mint`, gross:
 * - a token: the wallet's summed change in that mint over every account it owns;
 * - SOL: the wallet's lamport change plus its wSOL change (merged), with everything that left
 *   or entered the wallet outside the swap added back: the fee when the wallet paid it, tips
 *   and third-party transfers, and the rent it paid net of the rent it got back.
 * Missing inputs give a reason, never a guess: no fee where one is needed is `fee_missing`.
 */
import type { Address } from "@solana/kit";
import { type Mint, type Raw, raw } from "@upb/core/model/amount";
import { WSOL_MINT } from "../constants";
import type { BalanceSnapshot, ParsedIx } from "../types";
import { ownerDeltas } from "./deltas";
import { netRentPaidBy, rentEvents } from "./rent";
import { feeTransfers, totalLamports } from "./transfers";

/** What one transaction or simulation shows: balances and every instruction that ran. */
export interface SwapEvidence {
  balances: BalanceSnapshot;
  /** Top level, in order (for a simulation: our own message, via ixToParsed). */
  instructions: readonly ParsedIx[];
  inner: readonly { index: number; instructions: ParsedIx[] }[];
}

export type Delivered =
  | { ok: true; raw: Raw }
  | { ok: false; reason: "fee_missing" | "not_delivered" };

/** The fee the wallet paid: 0 when another account is the fee payer (sponsored), null if unknown. */
export function walletFee(balances: BalanceSnapshot, wallet: Address): bigint | null {
  if (balances.accountKeys[0] !== wallet) return 0n;
  return balances.fee;
}

/** SOL that left the wallet outside the swap: fee + tips + third party + net rent. */
export function solOutsideSwap(evidence: SwapEvidence, wallet: Address): bigint | null {
  const fee = walletFee(evidence.balances, wallet);
  if (fee === null) return null;
  const { balances, instructions, inner } = evidence;
  const transfers = totalLamports(feeTransfers(balances, wallet, instructions, inner));
  const rent = netRentPaidBy(rentEvents(balances, instructions, inner), wallet);
  return fee + transfers + rent;
}

export function deliveredBySwap(evidence: SwapEvidence, wallet: Address, mint: Mint): Delivered {
  let delta = ownerDeltas(evidence.balances, wallet).get(mint) ?? 0n;
  if (mint === WSOL_MINT) {
    const outside = solOutsideSwap(evidence, wallet);
    if (outside === null) return { ok: false, reason: "fee_missing" };
    delta += outside;
  }
  return delta < 0n ? { ok: false, reason: "not_delivered" } : { ok: true, raw: raw(delta) };
}
