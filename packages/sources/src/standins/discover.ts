/**
 * Choosing stand-in takers (pure). A stand-in is a public wallet that holds a reviewed token,
 * used as `taker` when a visitor quotes without a wallet, so the route quoted is one the
 * provider can build. We never sign for it and never hold its keys.
 *
 * Candidates come from recent swaps through the token's reference pool (the public RPC refuses
 * getTokenLargestAccounts): signers that hold the token in their canonical ATA afterwards. A
 * candidate is kept only when the wallet is an ordinary on-curve System account with SOL to
 * pay fees, its ATA for the token holds enough, is initialised, not frozen and has no
 * delegate, and none of its ATAs for other reviewed mints is frozen (spike F11: a frozen
 * output account fails the swap).
 */
import { type Address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import type { Mint } from "@upb/core/model/amount";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, ParsedTx } from "@upb/solana/types";

/** Fees and rent for a simulated swap fit in this; below it a wallet cannot stand in. */
export const MIN_STAND_IN_LAMPORTS = 50_000_000n;

/** The least a stand-in must hold: 0.01 of a whole token (one unit for 0-1 decimals). */
export function minStandInAmount(decimals: number): bigint {
  return decimals >= 2 ? 10n ** BigInt(decimals - 2) : 1n;
}

export interface TokenAccountState {
  mint: Address;
  owner: Address;
  amount: bigint;
  hasDelegate: boolean;
  state: "uninitialized" | "initialized" | "frozen";
}

const decoder = getAddressDecoder();
const encoder = getAddressEncoder();
/** SPL token account: mint 0, owner 32, amount 64, delegate COption 72 (tag u32), state 108. */
const TOKEN_ACCOUNT_SIZE = 165;

export function decodeTokenAccount(account: AccountInfo | null): TokenAccountState | null {
  if (account === null) return null;
  if (account.owner !== TOKEN_PROGRAM && account.owner !== TOKEN_2022_PROGRAM) return null;
  const data = account.data;
  if (data.length < TOKEN_ACCOUNT_SIZE) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const states = ["uninitialized", "initialized", "frozen"] as const;
  const state = states[data[108] ?? 255];
  if (state === undefined) return null;
  return {
    mint: decoder.decode(data.subarray(0, 32)),
    owner: decoder.decode(data.subarray(32, 64)),
    amount: view.getBigUint64(64, true),
    hasDelegate: view.getUint32(72, true) !== 0,
    state,
  };
}

/** True for an address with a private key (a wallet, not a program-derived address). */
export function isWalletAddress(address: Address): boolean {
  return isOnCurve(new Uint8Array(encoder.encode(address)));
}

/** Signers of successful transactions that hold `mint` afterwards, most first. */
export function candidatesFrom(txs: readonly (ParsedTx | null)[], mint: Mint): Address[] {
  const best = new Map<Address, bigint>();
  for (const tx of txs) {
    if (tx === null || tx.failed) continue;
    for (const balance of tx.balances.postTokens) {
      const owner = balance.owner;
      if (balance.mint !== mint || owner === null) continue;
      if (!tx.signers.includes(owner) || !isWalletAddress(owner)) continue;
      if (balance.amount > (best.get(owner) ?? -1n)) best.set(owner, balance.amount);
    }
  }
  return [...best.entries()]
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map((e) => e[0]);
}

export interface StandInCheck {
  wallet: AccountInfo | null;
  /** The wallet's ATA for the token it stands in for (null for SOL). */
  tokenAccount: AccountInfo | null;
  /** The wallet's ATAs for every other reviewed mint (missing ones are null). */
  otherAccounts: readonly (AccountInfo | null)[];
}

export type StandInRefusal =
  | "not_a_wallet"
  | "low_sol"
  | "no_token_account"
  | "not_owner"
  | "low_balance"
  | "frozen"
  | "delegate";

/** Why a wallet cannot stand in for `mint` (WSOL_MINT = native SOL), or null when it can. */
export function refuseStandIn(
  wallet: Address,
  mint: Mint,
  minAmount: bigint,
  check: StandInCheck,
  sol: boolean,
): StandInRefusal | null {
  const account = check.wallet;
  if (!isWalletAddress(wallet)) return "not_a_wallet";
  if (account === null || account.owner !== SYSTEM_PROGRAM || account.data.length > 0) {
    return "not_a_wallet";
  }
  const lamportsNeeded = MIN_STAND_IN_LAMPORTS + (sol ? minAmount : 0n);
  if (account.lamports < lamportsNeeded) return "low_sol";
  for (const other of check.otherAccounts) {
    if (decodeTokenAccount(other)?.state === "frozen") return "frozen";
  }
  if (sol) return null;
  const token = decodeTokenAccount(check.tokenAccount);
  if (token === null || token.state === "uninitialized") return "no_token_account";
  if (token.owner !== wallet || (token.mint as string) !== mint) return "not_owner";
  if (token.state === "frozen") return "frozen";
  if (token.hasDelegate) return "delegate";
  if (token.amount < minAmount) return "low_balance";
  return null;
}
