/**
 * Strict, shared extractor for bounded (<= 1.00%) protocol/provider fee transfers and
 * readonly-only tag/guard instructions across meta-aggregators (LI.FI, Relay, Rango).
 * Never permits Approve, SetAuthority, foreign signers, or transfers above MAX_PROTOCOL_FEE_BPS.
 */
import type { Address } from "@solana/kit";
import { withinProtocolFeeCap } from "@upb/core/fees";
import { type Mint, raw } from "@upb/core/model/amount";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import type { Ix, ProtocolFeeTransfer } from "@upb/solana/types";
import type { TakerAccounts } from "./accounts";
import { readU64 } from "./instruction";

export interface ProtocolFeeExpect {
  readonly kind: ProtocolFeeTransfer["kind"];
  readonly mint: Mint;
  /** Exact quoted fee upper bound (also enforced <= 1.00% of `baseAmount`). */
  readonly maxAmount: bigint;
  /** Sell amount (for input_*) or floor (for output_*) used to enforce <= 1.00% hard cap. */
  readonly baseAmount: bigint;
}

/** True only when `ix` is on an explicitly allowed tag/guard program with zero signers and zero writable accounts. */
export function isReadonlyDiscardable(ix: Ix, allowedPrograms: ReadonlySet<Address>): boolean {
  if (!allowedPrograms.has(ix.programAddress)) return false;
  return ix.accounts.every((a) => a.role === "r");
}

/**
 * Discards only ComputeBudget, taker-owned ATA creates, and taker WSOL wrap/unwrap instructions
 * (System transfer into taker's own ATA, SyncNative = 17, or CloseAccount = 9 refunding taker).
 * Foreign transfers, delegates (Approve = 4 / ApproveChecked = 13), and SetAuthority (6) fail closed.
 */
export function isDiscardablePrelude(ix: Ix, accounts: TakerAccounts): boolean {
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
 * Matches a single exact-amount protocol fee transfer instruction against `expect`.
 * Returns `"zero_noop"` for harmless 0-lamport SOL fee transfers (e.g. Relay trailing slot),
 * a validated `ProtocolFeeTransfer` on match, or `null` if the instruction is not a valid fee transfer.
 */
export function matchProtocolFeeIx(
  ix: Ix,
  accounts: TakerAccounts,
  expect: ProtocolFeeExpect,
): ProtocolFeeTransfer | "zero_noop" | null {
  if (expect.kind === "input_sol") {
    if (ix.programAddress !== SYSTEM_PROGRAM || ix.data.length !== 12) return null;
    if (ix.data[0] !== 2 || ix.data[1] !== 0 || ix.data[2] !== 0 || ix.data[3] !== 0) return null;
    const from = ix.accounts[0]?.address;
    const to = ix.accounts[1]?.address;
    if (from !== accounts.taker || to === undefined) return null;
    if (to === accounts.taker || to === accounts.source || to === accounts.destination) return null;
    const lamports = readU64(ix.data, 4);
    if (lamports === null) return null;
    if (lamports === 0n) return "zero_noop";
    if (lamports > expect.maxAmount || !withinProtocolFeeCap(lamports, expect.baseAmount)) {
      return null;
    }
    return { kind: "input_sol", destination: to, amount: raw(lamports) };
  }

  if (ix.programAddress !== TOKEN_PROGRAM && ix.programAddress !== TOKEN_2022_PROGRAM) return null;
  const expectedSource = expect.kind === "input_token" ? accounts.source : accounts.destination;
  const tag = ix.data[0];

  if (tag === 3 && ix.data.length === 9 && ix.accounts.length === 3) {
    const src = ix.accounts[0]?.address;
    const dst = ix.accounts[1]?.address;
    const auth = ix.accounts[2]?.address;
    const amt = readU64(ix.data, 1);
    if (
      src !== expectedSource ||
      auth !== accounts.taker ||
      dst === undefined ||
      dst === src ||
      amt === null ||
      amt <= 0n ||
      amt > expect.maxAmount ||
      !withinProtocolFeeCap(amt, expect.baseAmount)
    ) {
      return null;
    }
    return {
      kind: expect.kind,
      destination: dst,
      amount: raw(amt),
      tokenProgram: ix.programAddress,
    };
  }

  if (tag === 12 && ix.data.length === 10 && ix.accounts.length === 4) {
    const src = ix.accounts[0]?.address;
    const mint = ix.accounts[1]?.address;
    const dst = ix.accounts[2]?.address;
    const auth = ix.accounts[3]?.address;
    const amt = readU64(ix.data, 1);
    const decimals = ix.data[9];
    if (
      src !== expectedSource ||
      mint !== (expect.mint as string) ||
      auth !== accounts.taker ||
      dst === undefined ||
      dst === src ||
      amt === null ||
      amt <= 0n ||
      decimals === undefined ||
      decimals > 18 ||
      amt > expect.maxAmount ||
      !withinProtocolFeeCap(amt, expect.baseAmount)
    ) {
      return null;
    }
    return {
      kind: expect.kind,
      destination: dst,
      amount: raw(amt),
      tokenProgram: ix.programAddress,
      mint: expect.mint,
      decimals,
    };
  }

  return null;
}
