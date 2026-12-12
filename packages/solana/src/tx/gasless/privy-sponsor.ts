/**
 * Static policy verifier and mode summary for Privy native Solana gas sponsorship.
 * Fail closed: verifies fee payer identity, zero fee-payer drain, strict Privy rent-refund
 * protection on CloseAccount, zero standing approvals or authority changes, and bounded lamports
 * with zero user USDC repayment requirement.
 */
import type { Address } from "@solana/kit";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
} from "../../constants";
import { isTokenProgram } from "../ata";
import { BUDGET_IX } from "../builders";
import type { ResolvedTable } from "../compile";
import { checkAtaRentIx, checkTokenIx } from "./policy-ix";
import type { GaslessPolicyReason, GaslessPolicyResult } from "./types";
import {
  BASE_FEE_PER_SIGNER,
  decodeCanonicalV0,
  extractV0Message,
  type ResolvedKey,
  resolveMessageKeys,
  u32le,
  u64le,
} from "./wire";

const TOKEN_TAG = {
  approve: 4,
  setAuthority: 6,
  closeAccount: 9,
  approveChecked: 13,
} as const;

export interface PrivySponsorConfig {
  readonly enabled: boolean;
  readonly feePayerAddress: Address;
  readonly maxLamports: bigint;
  readonly dailyLamports: bigint;
  readonly perWalletDailyLamports: bigint;
  readonly allowedPrograms?: readonly Address[];
  readonly allowAtaRentLamports?: bigint;
}

export type SponsorshipMode = "privy" | "kora" | "none";

export interface SponsorshipInput {
  readonly enabled: boolean;
  readonly privySponsorEnabled: boolean;
  readonly feePayerAddress: string | null;
  readonly privyFeePayerAddress: string | null;
  readonly dailyLamports: bigint | null;
  readonly perWalletDailyLamports: bigint | null;
}

export interface SponsorshipSummary {
  readonly mode: SponsorshipMode;
  readonly enabled: boolean;
  readonly feePayer: string | null;
  readonly dailyCapLamports: string | null;
  readonly perWalletCapLamports: string | null;
}

const fail = (reason: GaslessPolicyReason, detail: string): GaslessPolicyResult => ({
  ok: false,
  reason,
  detail,
});

function computePriorityLamports(cuLimit: number | null, cuPrice: bigint | null): bigint {
  if (cuLimit === null || cuPrice === null || cuPrice === 0n) return 0n;
  return (BigInt(cuLimit) * cuPrice + 999_999n) / 1_000_000n;
}

function checkHeader(
  keys: readonly ResolvedKey[],
  feePayer: Address,
  wallet: Address,
): GaslessPolicyResult | null {
  const fp = keys[0];
  if (!fp?.static || !fp.signer || !fp.writable || fp.address !== feePayer) {
    return fail("fee_payer_mismatch", "accountKeys[0] must be the configured Privy fee payer");
  }
  const signers = keys.filter((k) => k.signer);
  if (signers.length !== 2 || signers[1]?.address !== wallet) {
    return fail("unexpected_signers", "Must have strictly two signers: fee payer and wallet");
  }
  return null;
}

function checkPrivyTokenIx(
  program: Address,
  accs: readonly ResolvedKey[],
  data: Uint8Array,
  feePayer: Address,
  wallet: Address,
  closeDests: Address[],
): GaslessPolicyResult | null {
  const tag = data[0];
  if (
    tag === TOKEN_TAG.approve ||
    tag === TOKEN_TAG.approveChecked ||
    tag === TOKEN_TAG.setAuthority
  ) {
    const verdict = checkTokenIx(program, accs, data, wallet, wallet, wallet);
    return verdict.ok ? null : verdict.result;
  }
  if (tag === TOKEN_TAG.closeAccount) {
    const [account, dest, owner] = accs;
    if (account?.address === feePayer || owner?.address === feePayer) {
      return fail("fee_payer_drain", "CloseAccount may not close or sign with fee payer");
    }
    if (accs.length < 3 || !dest?.static || !owner?.static || owner.address !== wallet) {
      return fail("unauthorized_close_authority", "CloseAccount owner must be wallet");
    }
    closeDests.push(dest.address);
    return null;
  }
  return accs.some((a) => a.address === feePayer)
    ? fail("fee_payer_drain", "Token ix may not reference fee payer")
    : null;
}

/** Static verifier for Privy-sponsored Solana v0 transactions (zero user USDC repayment). */
export function checkPrivySponsoredTransaction(
  tx: Uint8Array,
  config: PrivySponsorConfig,
  wallet: Address,
  tables?: readonly ResolvedTable[],
): GaslessPolicyResult {
  if (!config.enabled) return fail("gasless_disabled", "Privy gas sponsorship is disabled");
  const authorizedRent = config.allowAtaRentLamports ?? 0n;
  const badCaps =
    config.maxLamports <= 0n ||
    config.dailyLamports <= 0n ||
    config.perWalletDailyLamports <= 0n ||
    authorizedRent < 0n;
  if (badCaps) return fail("invalid_config", "Lamport caps must be positive");
  if (config.feePayerAddress === wallet) {
    return fail("fee_payer_is_wallet", "Fee payer cannot be the user wallet");
  }

  const extracted = extractV0Message(tx);
  if (extracted === null) return fail("malformed_transaction", "Not a valid v0 transaction");
  const dec = decodeCanonicalV0(extracted.message);
  if (!dec.ok) {
    return dec.kind === "non_canonical"
      ? fail("non_canonical_message", "Message does not re-encode canonically")
      : fail("malformed_transaction", "Failed to decode v0 compiled message");
  }
  const m = dec.msg;
  if (extracted.wireSigCount !== null && extracted.wireSigCount !== m.header.numSignerAccounts) {
    return fail("unexpected_signers", "Wire signature count does not match message header");
  }

  for (const l of m.addressTableLookups ?? []) {
    const t = tables?.find((x) => x.address === l.lookupTableAddress);
    if (
      t !== undefined &&
      [...l.writableIndexes, ...l.readonlyIndexes].some(
        (i) => t.addresses[i] === config.feePayerAddress,
      )
    ) {
      return fail("fee_payer_in_lookup_table", "Fee payer cannot appear in a lookup table");
    }
  }
  const keys = resolveMessageKeys(m, tables ?? []);
  if (keys === null) return fail("malformed_transaction", "Invalid keys or lookup tables");
  const headerErr = checkHeader(keys, config.feePayerAddress, wallet);
  if (headerErr !== null) return headerErr;

  const allowedPrograms =
    config.allowedPrograms === undefined
      ? null
      : new Set<Address>([...config.allowedPrograms, LIGHTHOUSE_PROGRAM]);

  let cuLimit: number | null = null;
  let cuPrice: bigint | null = null;
  let rentSpent = 0n;
  const closeDests: Address[] = [];

  for (const ix of m.instructions) {
    const program = keys[ix.programAddressIndex];
    if (!program?.static) {
      return fail("malformed_transaction", "Instruction program must be a static key");
    }
    const accs: ResolvedKey[] = [];
    for (const idx of ix.accountIndices ?? []) {
      const k = keys[idx];
      if (k === undefined) return fail("malformed_transaction", "Instruction account out of range");
      accs.push(k);
    }
    const data = Uint8Array.from(ix.data ?? []);
    const touchesFeePayer = accs.some((a) => a.address === config.feePayerAddress);

    if (program.address === COMPUTE_BUDGET_PROGRAM) {
      if (accs.length !== 0)
        return fail("fee_payer_writable_account", "ComputeBudget takes 0 accounts");
      if (data[0] === BUDGET_IX.setComputeUnitLimit && data.length === 5) cuLimit = u32le(data, 1);
      else if (data[0] === BUDGET_IX.setComputeUnitPrice && data.length === 9)
        cuPrice = u64le(data, 1);
      continue;
    }
    if (program.address === SYSTEM_PROGRAM) {
      if (touchesFeePayer) return fail("fee_payer_drain", "System ix may not reference fee payer");
      continue;
    }
    if (program.address === ATA_PROGRAM) {
      if (!touchesFeePayer) continue;
      const rentRes = checkAtaRentIx(accs, data, config.feePayerAddress, wallet);
      if (!rentRes.ok) return rentRes.result;
      rentSpent += rentRes.rent;
      if (rentSpent > authorizedRent) {
        return fail("unauthorized_fee_payer_rent", "Fee-payer ATA rent exceeds authorized budget");
      }
      continue;
    }
    if (isTokenProgram(program.address)) {
      const err = checkPrivyTokenIx(
        program.address,
        accs,
        data,
        config.feePayerAddress,
        wallet,
        closeDests,
      );
      if (err !== null) return err;
      continue;
    }
    if (touchesFeePayer) {
      return fail("fee_payer_in_program_ix", "Fee payer may not appear in program instructions");
    }
    if (allowedPrograms !== null && !allowedPrograms.has(program.address)) {
      return fail("disallowed_program", `Program ${program.address} is not allowlisted`);
    }
  }

  for (const dest of closeDests) {
    if (rentSpent > 0n && dest !== config.feePayerAddress) {
      return fail("unauthorized_close_authority", "CloseAccount must refund rent to fee payer");
    }
    if (rentSpent === 0n && dest !== wallet) {
      return fail("unauthorized_close_authority", "CloseAccount destination must be wallet");
    }
  }

  const estimatedLamports =
    BigInt(m.header.numSignerAccounts) * BASE_FEE_PER_SIGNER +
    computePriorityLamports(cuLimit, cuPrice) +
    rentSpent;
  if (estimatedLamports > config.maxLamports) {
    return fail("lamports_exceed_cap", "Estimated fee-payer lamports exceed maxLamports");
  }

  return {
    ok: true,
    feePayer: config.feePayerAddress,
    wallet,
    repaymentDestination: config.feePayerAddress,
    repaymentRaw: 0n,
    estimatedLamports,
  };
}

const posLamportText = (v: bigint | null): string | null =>
  v !== null && v > 0n ? v.toString() : null;

/** Summarizes the active gas sponsorship mode (Privy native > Kora > none), failing closed. */
export function describeSponsorship(gasless: SponsorshipInput): SponsorshipSummary {
  const dailyCapLamports = posLamportText(gasless.dailyLamports);
  const perWalletCapLamports = posLamportText(gasless.perWalletDailyLamports);
  const privyAddr = gasless.privyFeePayerAddress?.trim() || null;
  if (gasless.privySponsorEnabled && privyAddr !== null) {
    return {
      mode: "privy",
      enabled: true,
      feePayer: privyAddr,
      dailyCapLamports,
      perWalletCapLamports,
    };
  }
  const koraAddr = gasless.feePayerAddress?.trim() || null;
  if (gasless.enabled && koraAddr !== null) {
    return {
      mode: "kora",
      enabled: true,
      feePayer: koraAddr,
      dailyCapLamports,
      perWalletCapLamports,
    };
  }
  return {
    mode: "none",
    enabled: false,
    feePayer: null,
    dailyCapLamports: null,
    perWalletCapLamports: null,
  };
}
