/**
 * The non-swap instructions we compose, encoded by hand (no client library in the signing
 * path). Layouts:
 * - Compute Budget: SetComputeUnitLimit = 2, u32 LE; SetComputeUnitPrice = 3, u64 LE
 *   (micro-lamports per CU); no accounts.
 * - ATA CreateIdempotent = [1]; accounts payer ws, ata w, owner r, mint r, System r,
 *   token program r.
 * - System Transfer = u32 LE 2, u64 LE lamports; accounts from ws, to w.
 * - Token SyncNative = [17], account w; CloseAccount = [9], account w, destination w,
 *   owner rs.
 */
import { type Address, address } from "@solana/kit";
import { MAX_COMPUTE_UNIT_LIMIT } from "@upb/core/fees";
import type { Mint } from "@upb/core/model/amount";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  MAX_TIP_LAMPORTS,
  SENDER_TIP_ACCOUNTS,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "../constants";
import type { Ix } from "../types";
import { isTokenProgram } from "./ata";

export const BUDGET_IX = { setComputeUnitLimit: 2, setComputeUnitPrice: 3 } as const;
export const SYSTEM_TRANSFER = 2;
export const ATA_CREATE_IDEMPOTENT = 1;
export const TOKEN_IX = {
  transfer: 3,
  closeAccount: 9,
  transferChecked: 12,
  syncNative: 17,
} as const;

const U64_MAX = 2n ** 64n - 1n;

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

export function u64le(value: bigint): number[] {
  if (value < 0n || value > U64_MAX) throw new RangeError("u64 out of range");
  return Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(8 * i)) & 0xffn));
}

export function setComputeUnitLimit(units: number): Ix {
  if (!Number.isInteger(units) || units <= 0 || units > MAX_COMPUTE_UNIT_LIMIT) {
    throw new RangeError("compute-unit limit out of range");
  }
  return {
    programAddress: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data: Uint8Array.from([BUDGET_IX.setComputeUnitLimit, ...u32le(units)]),
  };
}

export function setComputeUnitPrice(microLamportsPerCu: bigint): Ix {
  return {
    programAddress: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data: Uint8Array.from([BUDGET_IX.setComputeUnitPrice, ...u64le(microLamportsPerCu)]),
  };
}

/** Creates `ata` for (owner, mint) if it does not exist; a no-op when it does. */
export function createAtaIdempotent(input: {
  payer: Address;
  ata: Address;
  owner: Address;
  mint: Mint | Address;
  tokenProgram: Address;
}): Ix {
  if (!isTokenProgram(input.tokenProgram)) throw new RangeError("ATA: not a token program");
  return {
    programAddress: ATA_PROGRAM,
    accounts: [
      { address: input.payer, role: "ws" },
      { address: input.ata, role: "w" },
      { address: input.owner, role: "r" },
      { address: address(input.mint), role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: input.tokenProgram, role: "r" },
    ],
    data: Uint8Array.of(ATA_CREATE_IDEMPOTENT),
  };
}

export function systemTransfer(from: Address, to: Address, lamports: bigint): Ix {
  return {
    programAddress: SYSTEM_PROGRAM,
    accounts: [
      { address: from, role: "ws" },
      { address: to, role: "w" },
    ],
    data: Uint8Array.from([...u32le(SYSTEM_TRANSFER), ...u64le(lamports)]),
  };
}

/** Makes a wSOL account's token amount match its lamports above rent. */
export function syncNative(account: Address): Ix {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [{ address: account, role: "w" }],
    data: Uint8Array.of(TOKEN_IX.syncNative),
  };
}

/** Wrap SOL: move `lamports` from the wallet into its own wSOL account and sync it. */
export function wrapSol(wallet: Address, wsolAccount: Address, lamports: bigint): Ix[] {
  if (lamports <= 0n) throw new RangeError("wrapSol: nothing to wrap");
  return [systemTransfer(wallet, wsolAccount, lamports), syncNative(wsolAccount)];
}

/** Close a token account, sending its lamports (rent and any wSOL) to `destination`. */
export function closeAccount(
  account: Address,
  destination: Address,
  owner: Address,
  tokenProgram: Address = TOKEN_PROGRAM,
): Ix {
  if (!isTokenProgram(tokenProgram)) throw new RangeError("close: not a token program");
  return {
    programAddress: tokenProgram,
    accounts: [
      { address: account, role: "w" },
      { address: destination, role: "w" },
      { address: owner, role: "rs" },
    ],
    data: Uint8Array.of(TOKEN_IX.closeAccount),
  };
}

/** Exact-amount SPL Token / Token-2022 Transfer (never Approve). */
export function tokenTransfer(input: {
  source: Address;
  destination: Address;
  authority: Address;
  amount: bigint;
  tokenProgram?: Address;
}): Ix {
  const tokenProgram = input.tokenProgram ?? TOKEN_PROGRAM;
  if (!isTokenProgram(tokenProgram)) throw new RangeError("transfer: not a token program");
  if (input.amount <= 0n) throw new RangeError("transfer: non-positive amount");
  return {
    programAddress: tokenProgram,
    accounts: [
      { address: input.source, role: "w" },
      { address: input.destination, role: "w" },
      { address: input.authority, role: "rs" },
    ],
    data: Uint8Array.from([TOKEN_IX.transfer, ...u64le(input.amount)]),
  };
}

/** Exact-amount SPL Token / Token-2022 TransferChecked (never Approve). */
export function tokenTransferChecked(input: {
  source: Address;
  mint: Mint | Address;
  destination: Address;
  authority: Address;
  amount: bigint;
  decimals: number;
  tokenProgram?: Address;
}): Ix {
  const tokenProgram = input.tokenProgram ?? TOKEN_PROGRAM;
  if (!isTokenProgram(tokenProgram)) throw new RangeError("transferChecked: not a token program");
  if (input.amount <= 0n) throw new RangeError("transferChecked: non-positive amount");
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 18) {
    throw new RangeError("transferChecked: decimals out of range");
  }
  return {
    programAddress: tokenProgram,
    accounts: [
      { address: input.source, role: "w" },
      { address: address(input.mint), role: "r" },
      { address: input.destination, role: "w" },
      { address: input.authority, role: "rs" },
    ],
    data: Uint8Array.from([TOKEN_IX.transferChecked, ...u64le(input.amount), input.decimals]),
  };
}

/** The Sender tip: to one of its published accounts, at most MAX_TIP_LAMPORTS. */
export function tipTransfer(wallet: Address, tipAccount: Address, lamports: bigint): Ix {
  if (!SENDER_TIP_ACCOUNTS.includes(tipAccount)) throw new RangeError("tip: not a Sender account");
  if (lamports <= 0n || lamports > MAX_TIP_LAMPORTS) throw new RangeError("tip: out of range");
  return systemTransfer(wallet, tipAccount, lamports);
}
