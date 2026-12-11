/**
 * Static policy checker for withdraw transactions.
 *
 * Independently decodes the compiled v0 message bytes and enforces:
 * - canonical v0 encoding with zero address lookup tables;
 * - exactly one signer (writable fee payer = expected.wallet), zero foreign signers;
 * - ONLY ComputeBudget (limit + price) + optional idempotent ATA create (exact recipient+mint)
 *   + exactly one SystemProgram Transfer OR SPL / Token-2022 TransferChecked;
 * - zero delegates, zero Approve / ApproveChecked / SetAuthority / CloseAccount instructions;
 * - exact destination, exact bigint amount, exact decimals, independently re-derived ATAs;
 * - zero unused accounts and exact writable account set.
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  type V0CompiledTransactionMessage,
} from "@solana/kit";
import { MAX_COMPUTE_UNIT_LIMIT, priorityLamports, withinPriorityCap } from "@upb/core/fees";
import { type Lamports, lamports, microLamportsPerCu, U64_MAX } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "../../constants";
import { deriveAta, tokenProgramOf } from "../ata";
import { ATA_CREATE_IDEMPOTENT, BUDGET_IX, SYSTEM_TRANSFER } from "../builders";
import { refuse } from "../refuse";
import {
  assertOnCurveAddress,
  type ExpectedTransfer,
  NATIVE_SOL_MINT,
  SIGNATURE_FEE,
  SPL_TRANSFER_CHECKED,
} from "./types";

/** SPL Token instruction tags that must never appear in a withdraw transaction. */
const FORBIDDEN_TOKEN_TAGS = new Set([
  4, // Approve
  5, // Revoke
  6, // SetAuthority
  9, // CloseAccount
  13, // ApproveChecked
]);

interface StaticKey {
  address: Address;
  signer: boolean;
  writable: boolean;
}

export interface TransferPolicyInfo {
  message: Uint8Array;
  blockhash: string;
  writable: readonly Address[];
  priority: Lamports;
  fee: Lamports;
}

type V0Message = V0CompiledTransactionMessage & { lifetimeToken: string };

function fail(reason: string, detail?: Record<string, string | number | boolean | null>): never {
  throw refuse("policy_refused", reason, detail);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function u32le(data: Uint8Array, at: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

function u64le(data: Uint8Array, at: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(at, true);
}

function decodeCanonicalV0(message: Uint8Array): V0Message {
  let decoded: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    decoded = getCompiledTransactionMessageDecoder().decode(message);
    const encoded = Uint8Array.from(getCompiledTransactionMessageEncoder().encode(decoded));
    if (!sameBytes(encoded, message)) fail("non_canonical");
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail("malformed");
  }
  if (decoded.version !== 0) fail("not_v0");
  if ((decoded.addressTableLookups?.length ?? 0) > 0) fail("lookup_tables_forbidden");
  return decoded;
}

function resolveStaticKeys(m: V0Message, wallet: Address): StaticKey[] {
  const { numSignerAccounts: s, numReadonlySignerAccounts: rs } = m.header;
  const ro = m.header.numReadonlyNonSignerAccounts;
  const n = m.staticAccounts.length;
  if (s === 0) fail("missing_signer");
  if (s > 1) fail("foreign_signer");
  if (rs !== 0) fail("readonly_payer");
  if (s + ro > n) fail("header");
  if (m.staticAccounts[0] !== wallet) fail("wrong_fee_payer");
  const keys: StaticKey[] = m.staticAccounts.map((address, i) => ({
    address,
    signer: i < s,
    writable: i < s ? i < s - rs : i < n - ro,
  }));
  if (new Set(keys.map((k) => k.address)).size !== keys.length) fail("duplicate_key");
  return keys;
}

function checkForbiddenInstructions(m: V0Message, keys: readonly StaticKey[]): void {
  for (const [position, ix] of m.instructions.entries()) {
    const program = keys[ix.programAddressIndex]?.address;
    if (program === undefined) fail("program_index", { position });
    const data = Uint8Array.from(ix.data ?? []);
    if (
      (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) &&
      data.length >= 1 &&
      FORBIDDEN_TOKEN_TAGS.has(data[0] ?? -1)
    ) {
      fail("forbidden_token_instruction", { position, tag: data[0] ?? -1 });
    }
  }
}

function checkComputeBudget(
  ix0: V0Message["instructions"][number] | undefined,
  ix1: V0Message["instructions"][number] | undefined,
  keys: readonly StaticKey[],
  expected: ExpectedTransfer,
  used: Set<Address>,
): Lamports {
  if (ix0 === undefined || ix1 === undefined) fail("missing_compute_budget");
  const p0 = keys[ix0.programAddressIndex]?.address;
  const p1 = keys[ix1.programAddressIndex]?.address;
  if (p0 !== COMPUTE_BUDGET_PROGRAM || p1 !== COMPUTE_BUDGET_PROGRAM) {
    fail("unexpected_compute_budget_program");
  }
  used.add(COMPUTE_BUDGET_PROGRAM);
  const d0 = Uint8Array.from(ix0.data ?? []);
  const d1 = Uint8Array.from(ix1.data ?? []);
  if (
    (ix0.accountIndices?.length ?? 0) !== 0 ||
    d0.length !== 5 ||
    d0[0] !== BUDGET_IX.setComputeUnitLimit
  ) {
    fail("invalid_compute_limit");
  }
  const units = u32le(d0, 1);
  if (units !== expected.computeUnitLimit || units <= 0 || units > MAX_COMPUTE_UNIT_LIMIT) {
    fail("compute_limit_mismatch");
  }
  if (
    (ix1.accountIndices?.length ?? 0) !== 0 ||
    d1.length !== 9 ||
    d1[0] !== BUDGET_IX.setComputeUnitPrice
  ) {
    fail("invalid_compute_price");
  }
  const price = u64le(d1, 1);
  if (price !== expected.computeUnitPrice) fail("compute_price_mismatch");
  const priority = priorityLamports(units, microLamportsPerCu(price));
  if (!withinPriorityCap(priority)) fail("priority_cap");
  return priority;
}

function resolveAccounts(
  ix: V0Message["instructions"][number],
  keys: readonly StaticKey[],
  used: Set<Address>,
): Address[] {
  const program = keys[ix.programAddressIndex]?.address;
  if (program === undefined) fail("program_index");
  used.add(program);
  return (ix.accountIndices ?? []).map((idx) => {
    const key = keys[idx];
    if (key === undefined) fail("account_index");
    used.add(key.address);
    return key.address;
  });
}

function exactAccounts(actual: readonly Address[], want: readonly Address[], reason: string): void {
  if (actual.length !== want.length || actual.some((a, i) => a !== want[i])) {
    fail(reason);
  }
}

export async function checkTransferPolicy(
  tx: Uint8Array | { message: Uint8Array },
  expected: ExpectedTransfer,
): Promise<TransferPolicyInfo> {
  const message = tx instanceof Uint8Array ? tx : tx.message;
  const wallet = assertOnCurveAddress(expected.wallet, "invalid_wallet");
  const recipient = assertOnCurveAddress(expected.recipient, "invalid_recipient");
  if (wallet === recipient) fail("self_transfer");
  if (expected.amount <= 0n || expected.amount > U64_MAX) fail("invalid_amount");

  const m = decodeCanonicalV0(message);
  const keys = resolveStaticKeys(m, wallet);
  checkForbiddenInstructions(m, keys);

  const expectedCount = expected.token === null ? 3 : expected.token.createRecipientAta ? 4 : 3;
  if (m.instructions.length !== expectedCount) {
    fail("unexpected_instruction_count", {
      expected: expectedCount,
      actual: m.instructions.length,
    });
  }

  const used = new Set<Address>();
  const priority = checkComputeBudget(m.instructions[0], m.instructions[1], keys, expected, used);

  let expectedWritable: Set<Address>;
  if (expected.token === null) {
    if (expected.mint !== NATIVE_SOL_MINT) fail("mint_mismatch");
    const ix = m.instructions[2];
    if (ix === undefined) fail("missing_transfer");
    if (keys[ix.programAddressIndex]?.address !== SYSTEM_PROGRAM) fail("unexpected_program");
    const accounts = resolveAccounts(ix, keys, used);
    exactAccounts(accounts, [wallet, recipient], "unexpected_transfer_accounts");
    const data = Uint8Array.from(ix.data ?? []);
    if (data.length !== 12 || u32le(data, 0) !== SYSTEM_TRANSFER) fail("invalid_system_transfer");
    if (u64le(data, 4) !== expected.amount) fail("amount_mismatch");
    expectedWritable = new Set([wallet, recipient]);
  } else {
    const t = expected.token;
    const tokenProgram = tokenProgramOf(t.program);
    if (t.tokenProgram !== tokenProgram) fail("token_program_mismatch");
    const [sourceAta, destinationAta] = await Promise.all([
      deriveAta(wallet, expected.mint, tokenProgram),
      deriveAta(recipient, expected.mint, tokenProgram),
    ]);
    if (t.sourceAta !== sourceAta || t.destinationAta !== destinationAta) {
      fail("ata_mismatch");
    }
    let transferIdx = 2;
    if (t.createRecipientAta) {
      const ataIx = m.instructions[2];
      if (ataIx === undefined) fail("missing_ata_create");
      if (keys[ataIx.programAddressIndex]?.address !== ATA_PROGRAM) fail("unexpected_ata_program");
      const ataAccounts = resolveAccounts(ataIx, keys, used);
      exactAccounts(
        ataAccounts,
        [
          wallet,
          destinationAta,
          recipient,
          expected.mint as string as Address,
          SYSTEM_PROGRAM,
          tokenProgram,
        ],
        "unexpected_ata_accounts",
      );
      const ataData = Uint8Array.from(ataIx.data ?? []);
      if (ataData.length !== 1 || ataData[0] !== ATA_CREATE_IDEMPOTENT) fail("invalid_ata_data");
      transferIdx = 3;
    }
    const txIx = m.instructions[transferIdx];
    if (txIx === undefined) fail("missing_transfer");
    if (keys[txIx.programAddressIndex]?.address !== tokenProgram) fail("unexpected_token_program");
    const accounts = resolveAccounts(txIx, keys, used);
    exactAccounts(
      accounts,
      [sourceAta, expected.mint as string as Address, destinationAta, wallet],
      "unexpected_transfer_accounts",
    );
    const data = Uint8Array.from(txIx.data ?? []);
    if (data.length !== 10 || data[0] !== SPL_TRANSFER_CHECKED) fail("invalid_transfer_checked");
    if (u64le(data, 1) !== expected.amount) fail("amount_mismatch");
    if (data[9] !== t.decimals) fail("decimals_mismatch");
    expectedWritable = new Set([wallet, sourceAta, destinationAta]);
  }

  if (keys.length !== used.size || keys.some((k) => !used.has(k.address))) {
    fail("unused_accounts");
  }
  for (const key of keys) {
    if (key.writable !== expectedWritable.has(key.address)) {
      fail("unexpected_write_access", { account: key.address });
    }
  }
  const writable = keys.filter((k) => k.writable).map((k) => k.address);
  return {
    message,
    blockhash: m.lifetimeToken,
    writable,
    priority,
    fee: lamports(SIGNATURE_FEE + priority),
  };
}
