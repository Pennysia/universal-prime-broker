/**
 * Sign-only Empty Token Account (ATA) rent reclaim transaction builder & simulation verifier.
 *
 * Composes one minimal v0 transaction with the wallet as fee payer, sole signer, and sole
 * lamports destination:
 *   SetComputeUnitLimit · SetComputeUnitPrice · CloseAccount(ata_1 -> wallet) · ... (1..16)
 *
 * Fail-closed security invariants:
 * - Only closes accounts owned by `wallet` with exact `amount === 0n` and `!frozen`.
 * - Refuses accounts with a foreign `closeAuthority` (Hard Rule #8).
 * - Refuses Token-2022 accounts carrying TLV extensions (e.g. withheld transfer fees).
 * - Refuses transactions where estimated fees >= reclaimed lamports.
 */
import { type Address, address } from "@solana/kit";
import { MAX_COMPUTE_UNIT_LIMIT, priorityLamports, withinPriorityCap } from "@upb/core/fees";
import {
  type Lamports,
  lamports,
  type MicroLamportsPerCu,
  type Mint,
} from "@upb/core/model/amount";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "../../constants";
import type { AccountInfo, Ix, SimResult } from "../../types";
import { isTokenProgram, type TokenProgram } from "../ata";
import { closeAccount, setComputeUnitLimit, setComputeUnitPrice } from "../builders";
import { compileV0 } from "../compile";
import { refuse } from "../refuse";
import { unsignedTransaction } from "../serialize";
import { decodeTokenAccount, TOKEN_ACCOUNT_BASE } from "../token-account";

export const MAX_RECLAIM_PER_TX = 16;
export const RECLAIM_BASE_CU = 6_000;
export const RECLAIM_PER_ACCOUNT_CU = 5_000;
export const RECLAIM_PRIORITY_MICROLAMPORTS = 5_000n as MicroLamportsPerCu;
const SIGNATURE_FEE = 5_000n;

export interface ReclaimableTokenAccount {
  readonly ata: Address;
  readonly mint: Mint;
  readonly program: TokenProgram;
  readonly lamports: Lamports;
}

export interface ReclaimTxInput {
  readonly wallet: Address;
  readonly blockhash: string;
  readonly accounts: readonly ReclaimableTokenAccount[];
  readonly microLamportsPerCu?: MicroLamportsPerCu;
}

export interface BuiltReclaimTx {
  readonly message: Uint8Array;
  readonly unsignedWire: Uint8Array;
  readonly accounts: readonly ReclaimableTokenAccount[];
  readonly totalReclaimedLamports: Lamports;
  readonly estimatedFeeLamports: Lamports;
  readonly netReclaimedLamports: Lamports;
}

/**
 * Strictly screens an on-chain token account for safe rent reclaim.
 * Returns null if the account is missing, non-empty, frozen, foreign-owned, has a foreign
 * closeAuthority, is native wSOL, or carries Token-2022 TLV extensions.
 */
export function screenReclaimableAccount(
  info: AccountInfo | null,
  wallet: Address,
): ReclaimableTokenAccount | null {
  if (info === null || info.lamports <= 0n) return null;
  if (info.owner !== TOKEN_PROGRAM && info.owner !== TOKEN_2022_PROGRAM) return null;
  // Refuse Token-2022 accounts carrying TLV extensions (e.g. withheld transfer fees).
  if (info.owner === TOKEN_2022_PROGRAM && info.data.length !== TOKEN_ACCOUNT_BASE) return null;

  const decoded = decodeTokenAccount(info);
  if (decoded === null) return null;
  if (decoded.owner !== wallet) return null;
  if (decoded.amount !== 0n || decoded.frozen) return null;
  if (decoded.nativeReserve !== null || decoded.mint === (WSOL_MINT as string)) return null;
  if (decoded.closeAuthority !== null && decoded.closeAuthority !== wallet) return null;
  if (!isTokenProgram(decoded.program)) return null;

  return {
    ata: info.address,
    mint: decoded.mint,
    program: decoded.program,
    lamports: info.lamports,
  };
}

/** Builds one unsigned v0 rent-reclaim transaction closing 1..16 empty token accounts. */
export function buildReclaimTx(input: ReclaimTxInput): BuiltReclaimTx {
  const { wallet, blockhash, accounts } = input;
  if (accounts.length === 0 || accounts.length > MAX_RECLAIM_PER_TX) {
    throw refuse("policy_refused", "invalid_reclaim_count");
  }
  const seen = new Set<string>();
  let total = 0n;
  for (const acc of accounts) {
    if (seen.has(acc.ata)) throw refuse("policy_refused", "duplicate_ata");
    if (!isTokenProgram(acc.program)) throw refuse("policy_refused", "token_program");
    if (acc.lamports <= 0n) throw refuse("policy_refused", "empty_rent");
    seen.add(acc.ata);
    total += acc.lamports;
  }

  const limit = RECLAIM_BASE_CU + accounts.length * RECLAIM_PER_ACCOUNT_CU;
  const price = input.microLamportsPerCu ?? RECLAIM_PRIORITY_MICROLAMPORTS;
  if (limit <= 0 || limit > MAX_COMPUTE_UNIT_LIMIT) {
    throw refuse("policy_refused", "compute_limit");
  }
  const prio = priorityLamports(limit, price);
  if (!withinPriorityCap(prio)) throw refuse("policy_refused", "priority_cap");

  const fee = lamports(SIGNATURE_FEE + prio);
  if (total <= fee) throw refuse("policy_refused", "reclaim_below_fee");

  const instructions: Ix[] = [
    setComputeUnitLimit(limit),
    setComputeUnitPrice(price),
    ...accounts.map((acc) => closeAccount(acc.ata, wallet, wallet, acc.program)),
  ];
  const compiled = compileV0({
    payer: address(wallet),
    instructions,
    blockhash,
    tables: [],
    keepStatic: new Set([address(wallet), ...accounts.map((a) => a.ata)]),
  });
  const message = compiled.message;
  const unsignedWire = unsignedTransaction(message);

  return {
    message,
    unsignedWire,
    accounts,
    totalReclaimedLamports: lamports(total),
    estimatedFeeLamports: fee,
    netReclaimedLamports: lamports(total - fee),
  };
}

/**
 * Verifies the simulation of a reclaim transaction:
 * - Zero instruction errors.
 * - Wallet remains a System account and strictly gains lamports net of fees.
 * - Every requested ATA is completely closed (`null` post-state).
 */
export function verifyReclaimSimulation(
  sim: SimResult,
  wallet: Address,
  expectedAtas: readonly Address[],
  preWalletLamports: Lamports,
): void {
  if (sim.err !== null) throw refuse("simulation_failed", "sim_err");
  if (sim.accounts.length < 1 + expectedAtas.length) {
    throw refuse("simulation_failed", "missing_sim_accounts");
  }
  const postWallet = sim.accounts[0] ?? null;
  if (postWallet === null || postWallet.owner !== SYSTEM_PROGRAM || postWallet.address !== wallet) {
    throw refuse("simulation_failed", "wallet_state_changed");
  }
  if (postWallet.lamports <= preWalletLamports) {
    throw refuse("simulation_failed", "no_net_rent_gain");
  }
  for (let i = 0; i < expectedAtas.length; i += 1) {
    if (sim.accounts[i + 1] !== null) {
      throw refuse("simulation_failed", "ata_not_closed");
    }
  }
}
