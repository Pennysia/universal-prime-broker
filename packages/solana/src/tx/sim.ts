/**
 * One simulation, normalised for the effects check (design 3.5, spikes F7-F9). A failed
 * simulation is `simulation_failed` (its accounts are all null, so it shows no effects); a
 * missing fee, units consumed or post-state is `simulation_unavailable` (never assumed); units
 * above our limit are `simulation_failed`. Each requested writable account is paired with the
 * pre-state we fetched before building and decoded as a token account on both sides. An
 * account closed in the transaction comes back System-owned with 0 lamports and no data: it
 * counts as absent, like one that never existed.
 */
import type { Address } from "@solana/kit";
import type { Lamports } from "@upb/core/model/amount";
import { SYSTEM_PROGRAM } from "../constants";
import type { AccountInfo, SimResult } from "../types";
import { refuse } from "./refuse";
import { decodeTokenAccount, type TokenAccountState } from "./token-account";

export interface AccountChange {
  address: Address;
  pre: AccountInfo | null;
  post: AccountInfo | null;
  preToken: TokenAccountState | null;
  postToken: TokenAccountState | null;
}

export interface NormalisedSim {
  fee: Lamports;
  unitsConsumed: bigint;
  /** One per requested account, in the order requested. */
  changes: AccountChange[];
  sim: SimResult;
}

/** Closed (System-owned, 0 lamports, no data) is the same as absent. */
export function present(info: AccountInfo | null): AccountInfo | null {
  if (info === null) return null;
  const closed = info.lamports === 0n && info.data.length === 0 && info.owner === SYSTEM_PROGRAM;
  return closed ? null : info;
}

export function normaliseSim(
  sim: SimResult,
  requested: readonly Address[],
  preState: ReadonlyMap<Address, AccountInfo | null>,
  computeUnitLimit: number,
  wallet: Address,
): NormalisedSim {
  if (sim.err !== null) {
    const detail =
      "instructionIndex" in sim.err
        ? { instruction: sim.err.instructionIndex, custom: sim.err.custom }
        : {};
    throw refuse("simulation_failed", "simulation_error", detail);
  }
  const fee = sim.balances.fee;
  if (fee === null) throw refuse("simulation_unavailable", "fee_missing");
  if (sim.unitsConsumed === null) throw refuse("simulation_unavailable", "units_missing");
  if (sim.unitsConsumed > BigInt(computeUnitLimit)) {
    throw refuse("simulation_failed", "compute_exceeded");
  }
  if (sim.accounts.length !== requested.length) {
    throw refuse("simulation_unavailable", "accounts_missing");
  }
  const changes = requested.map((address, i): AccountChange => {
    if (!preState.has(address)) throw refuse("simulation_unavailable", "pre_state_missing");
    const pre = present(preState.get(address) ?? null);
    const post = present(sim.accounts[i] ?? null);
    return {
      address,
      pre,
      post,
      preToken: decodeTokenAccount(pre),
      postToken: decodeTokenAccount(post),
    };
  });
  // The fee payer always exists after a successful simulation; if not, the answer is unusable.
  if (changes.find((c) => c.address === wallet)?.post == null) {
    throw refuse("simulation_unavailable", "accounts_missing");
  }
  return { fee, unitsConsumed: sim.unitsConsumed, changes, sim };
}
