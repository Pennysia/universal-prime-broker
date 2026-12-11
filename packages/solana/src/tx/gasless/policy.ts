/**
 * Static policy verifier for Kora-sponsored (gasless) Solana v0 transactions.
 * Fail closed: verifies fee payer identity, zero fee-payer drain, strict USDC repayment to the
 * canonical ATA of config.feePaymentOwner within maxFeeRaw, zero unauthorized delegates or close
 * authorities, and zero extra signers.
 */
import { type Address, address } from "@solana/kit";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "../../constants";
import { deriveAta, isTokenProgram } from "../ata";
import { BUDGET_IX } from "../builders";
import { checkAtaRentIx, checkTokenIx } from "./policy-ix";
import {
  type ExpectedRepayment,
  type GaslessConfig,
  type GaslessPolicyReason,
  type GaslessPolicyResult,
  USDC_MINT,
} from "./types";
import {
  BASE_FEE_PER_SIGNER,
  decodeCanonicalV0,
  extractV0Message,
  type ResolvedKey,
  resolveMessageKeys,
  u32le,
  u64le,
} from "./wire";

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
    return fail("fee_payer_mismatch", "accountKeys[0] must be the configured fee payer");
  }
  const signers = keys.filter((k) => k.signer);
  if (signers.length !== 2 || signers[1]?.address !== wallet) {
    return fail("unexpected_signers", "Must have strictly two signers: fee payer and wallet");
  }
  if (keys.some((k) => !k.static && k.address === feePayer)) {
    return fail("fee_payer_in_lookup_table", "Fee payer cannot appear in a lookup table");
  }
  return null;
}

export async function checkGaslessTransaction(
  tx: Uint8Array,
  config: GaslessConfig,
  expectedRepayment: ExpectedRepayment,
): Promise<GaslessPolicyResult> {
  if (!config.enabled) return fail("gasless_disabled", "Gasless sponsorship is disabled");
  if (
    config.maxFeeRaw <= 0n ||
    config.maxLamports <= 0n ||
    expectedRepayment.maxRepaymentRaw <= 0n
  ) {
    return fail("invalid_config", "Fee and lamport caps must be positive");
  }
  if (expectedRepayment.maxRepaymentRaw > config.maxFeeRaw) {
    return fail("repayment_exceeds_max_fee", "Expected max repayment exceeds maxFeeRaw");
  }
  if (config.feePayerAddress === expectedRepayment.wallet) {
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

  const keys = resolveMessageKeys(m, expectedRepayment.tables ?? []);
  if (keys === null) return fail("malformed_transaction", "Invalid keys or lookup tables");
  const headerErr = checkHeader(keys, config.feePayerAddress, expectedRepayment.wallet);
  if (headerErr !== null) return headerErr;

  const repaymentMint = config.repaymentMint ?? USDC_MINT;
  const repaymentMintAddr = address(repaymentMint);
  const canonicalAta = await deriveAta(config.feePaymentOwner, repaymentMint, TOKEN_PROGRAM);
  if (expectedRepayment.repaymentAta !== canonicalAta) {
    return fail(
      "invalid_repayment_destination",
      "Expected ATA mismatches feePaymentOwner USDC ATA",
    );
  }

  const allowedPrograms =
    expectedRepayment.allowedPrograms === undefined
      ? null
      : new Set<Address>([...expectedRepayment.allowedPrograms, LIGHTHOUSE_PROGRAM]);
  const authorizedRent = expectedRepayment.authorizedRentLamports ?? 0n;

  let cuLimit: number | null = null;
  let cuPrice: bigint | null = null;
  let rentSpent = 0n;
  let repaymentCount = 0;
  let repaymentAmount = 0n;

  for (const ix of m.instructions) {
    const program = keys[ix.programAddressIndex];
    if (program === undefined || !program.static) {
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
      if (accs.length !== 0) {
        return fail("fee_payer_writable_account", "ComputeBudget takes 0 accounts");
      }
      if (data[0] === BUDGET_IX.setComputeUnitLimit && data.length === 5) cuLimit = u32le(data, 1);
      else if (data[0] === BUDGET_IX.setComputeUnitPrice && data.length === 9) {
        cuPrice = u64le(data, 1);
      }
      continue;
    }
    if (program.address === SYSTEM_PROGRAM) {
      if (touchesFeePayer) return fail("fee_payer_drain", "System ix may not reference fee payer");
      continue;
    }
    if (program.address === ATA_PROGRAM) {
      if (!touchesFeePayer) continue;
      const rentRes = checkAtaRentIx(accs, data, config.feePayerAddress, expectedRepayment.wallet);
      if (!rentRes.ok) return rentRes.result;
      rentSpent += rentRes.rent;
      if (rentSpent > authorizedRent) {
        return fail("unauthorized_fee_payer_rent", "Fee-payer ATA rent exceeds authorized budget");
      }
      continue;
    }
    if (isTokenProgram(program.address)) {
      if (touchesFeePayer) return fail("fee_payer_drain", "Token ix may not reference fee payer");
      const verdict = checkTokenIx(
        program.address,
        accs,
        data,
        expectedRepayment.wallet,
        canonicalAta,
        repaymentMintAddr,
      );
      if (!verdict.ok) return verdict.result;
      if (verdict.repayment !== null) {
        repaymentCount += 1;
        repaymentAmount = verdict.repayment;
      }
      continue;
    }
    if (touchesFeePayer) {
      return fail("fee_payer_in_program_ix", "Fee payer may not appear in program instructions");
    }
    if (allowedPrograms !== null && !allowedPrograms.has(program.address)) {
      return fail("disallowed_program", `Program ${program.address} is not allowlisted`);
    }
  }

  if (repaymentCount === 0) return fail("missing_repayment", "No USDC repayment transfer found");
  if (repaymentCount > 1) return fail("duplicate_repayment", "Multiple repayment transfers found");
  if (repaymentAmount <= 0n) return fail("invalid_repayment_amount", "Repayment must be positive");
  if (repaymentAmount > config.maxFeeRaw) {
    return fail("repayment_exceeds_max_fee", "Repayment exceeds configured maxFeeRaw");
  }
  if (repaymentAmount > expectedRepayment.maxRepaymentRaw) {
    return fail("repayment_exceeds_expected", "Repayment exceeds expected maxRepaymentRaw");
  }
  if (
    expectedRepayment.exactRepaymentRaw !== undefined &&
    repaymentAmount !== expectedRepayment.exactRepaymentRaw
  ) {
    return fail("repayment_amount_mismatch", "Repayment does not match exact expected amount");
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
    wallet: expectedRepayment.wallet,
    repaymentDestination: canonicalAta,
    repaymentRaw: repaymentAmount,
    estimatedLamports,
  };
}
