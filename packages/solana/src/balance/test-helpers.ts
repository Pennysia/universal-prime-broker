/** Test-only builders for balance snapshots (imported only from *.test.ts). */
import { type Address, address } from "@solana/kit";
import { lamports, type Mint, mint, raw } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { TOKEN_PROGRAM } from "../constants";
import type { BalanceSnapshot, ParsedIx, TokenBalance } from "../types";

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

export function parsedIx(
  programId: Address,
  type: string,
  info: Record<string, unknown>,
  stackHeight = 1,
): ParsedIx {
  return { programId, accounts: [], parsed: { type, info }, data: null, stackHeight };
}

export function rawIx(programId: Address, accounts: Address[], data: number[]): ParsedIx {
  return {
    programId,
    accounts,
    parsed: null,
    data: base58Encode(Uint8Array.from(data)),
    stackHeight: 1,
  };
}

/** Little-endian u64 bytes. */
export function u64le(value: bigint): number[] {
  return Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(8 * i)) & 0xffn));
}
