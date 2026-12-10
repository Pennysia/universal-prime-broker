/**
 * Balance deltas of one transaction or simulation (design H6): per account index,
 * (post ?? 0) − (pre ?? 0), so an account opened or closed in the transaction counts from or
 * to zero; then summed by (owner, mint). wSOL is merged with SOL: the wallet's SOL change is
 * its own lamport change plus the change of every wSOL account it owns.
 */
import type { Address } from "@solana/kit";
import type { Mint, Raw } from "@upb/core/model/amount";
import { WSOL_MINT } from "../constants";
import type { BalanceSnapshot, TokenBalance } from "../types";

export interface TokenDelta {
  index: number;
  account: Address;
  mint: Mint;
  /** Owner before and after; null when that side has no balance (opened or closed). */
  preOwner: Address | null;
  postOwner: Address | null;
  pre: Raw | null;
  post: Raw | null;
  /** (post ?? 0) − (pre ?? 0). */
  delta: bigint;
}

function byIndex(list: readonly TokenBalance[]): Map<number, TokenBalance> {
  return new Map(list.map((b) => [b.accountIndex, b]));
}

/** One row per token account that has a balance before or after, in index order. */
export function tokenDeltas(snapshot: BalanceSnapshot): TokenDelta[] {
  const pre = byIndex(snapshot.preTokens);
  const post = byIndex(snapshot.postTokens);
  const indexes = [...new Set([...pre.keys(), ...post.keys()])].sort((a, b) => a - b);
  return indexes.flatMap((index): TokenDelta[] => {
    const a = pre.get(index);
    const b = post.get(index);
    const account = snapshot.accountKeys[index];
    const tokenMint = b?.mint ?? a?.mint;
    if (account === undefined || tokenMint === undefined) return [];
    return [
      {
        index,
        account,
        mint: tokenMint,
        preOwner: a?.owner ?? null,
        postOwner: b?.owner ?? null,
        pre: a?.amount ?? null,
        post: b?.amount ?? null,
        delta: (b?.amount ?? 0n) - (a?.amount ?? 0n),
      },
    ];
  });
}

/** post − pre lamports of the account at `index` (0 when the index is out of range). */
export function lamportDelta(snapshot: BalanceSnapshot, index: number): bigint {
  return (snapshot.postLamports[index] ?? 0n) - (snapshot.preLamports[index] ?? 0n);
}

/** Lamport change of `account`, or 0 when the transaction does not touch it. */
export function accountLamportDelta(snapshot: BalanceSnapshot, account: Address): bigint {
  const index = snapshot.accountKeys.indexOf(account);
  return index < 0 ? 0n : lamportDelta(snapshot, index);
}

/**
 * The owner's change per mint: each account counts its post amount if the owner held it after,
 * minus its pre amount if the owner held it before. SOL (as WSOL_MINT) adds the owner's own
 * lamport change. Mints with no change are left out.
 */
export function ownerDeltas(snapshot: BalanceSnapshot, owner: Address): Map<Mint, bigint> {
  const out = new Map<Mint, bigint>();
  const add = (key: Mint, amount: bigint) => out.set(key, (out.get(key) ?? 0n) + amount);
  for (const row of tokenDeltas(snapshot)) {
    const after = row.postOwner === owner ? (row.post ?? 0n) : 0n;
    const before = row.preOwner === owner ? (row.pre ?? 0n) : 0n;
    if (after !== before) add(row.mint, after - before);
  }
  const sol = accountLamportDelta(snapshot, owner);
  if (sol !== 0n) add(WSOL_MINT, sol);
  for (const [key, value] of out) if (value === 0n) out.delete(key);
  return out;
}
