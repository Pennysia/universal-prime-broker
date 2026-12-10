/** Test-only builders for balance snapshots (imported only from *.test.ts). */
import { type Address, address } from "@solana/kit";
import { lamports, type Mint, mint, raw } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { TOKEN_PROGRAM } from "../constants";
import type { BalanceSnapshot, TokenBalance } from "../types";

/** A deterministic address from one byte (never a real account). */
export function addr(n: number): Address {
  return address(base58Encode(new Uint8Array(32).fill(n)));
}

export function mintOf(n: number): Mint {
  return mint(addr(n));
}

export interface AccountSpec {
  key: Address;
  pre: bigint;
  post: bigint;
}

export interface TokenSpec {
  index: number;
  mint: Mint;
  owner: Address;
  pre?: bigint;
  post?: bigint;
  decimals?: number;
}

function balance(spec: TokenSpec, amount: bigint): TokenBalance {
  return {
    accountIndex: spec.index,
    mint: spec.mint,
    owner: spec.owner,
    programId: TOKEN_PROGRAM,
    amount: raw(amount),
    decimals: spec.decimals ?? 6,
  };
}

export function snapshot(
  accounts: readonly AccountSpec[],
  tokens: readonly TokenSpec[],
  fee: bigint | null = 5_000n,
): BalanceSnapshot {
  return {
    accountKeys: accounts.map((a) => a.key),
    preLamports: accounts.map((a) => lamports(a.pre)),
    postLamports: accounts.map((a) => lamports(a.post)),
    preTokens: tokens.flatMap((t) => (t.pre === undefined ? [] : [balance(t, t.pre)])),
    postTokens: tokens.flatMap((t) => (t.post === undefined ? [] : [balance(t, t.post)])),
    fee: fee === null ? null : lamports(fee),
  };
}
