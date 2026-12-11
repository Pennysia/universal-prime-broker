/**
 * Unpacks a LiquidMesh `swapTransaction` (Solana v0 or V1 / SIMD-0385) into a single router
 * swap instruction plus the lookup tables needed to recompose it as v0.
 *
 * Security invariants:
 * - Exact wire byte consumption (trailing bytes refused).
 * - Only v0 (<= 1,232 bytes) and V1 (<= 4,096 bytes) accepted; legacy refused.
 * - Exactly one signature slot, one required signer, and fee payer === taker (no sponsor).
 * - v0 address lookup tables are resolved read-only from chain via our RPC (never trusted).
 * - V1 carries no lookup tables, so we return LiquidMesh's shared ALT for v0 compression.
 * - Only ComputeBudget and ATA Create/CreateIdempotent instructions may be discarded; any
 *   other non-router instruction or a second router instruction is refused.
 * - Single router `swap` instruction: taker is sole signer (`ws` at [0]), no commission or
 *   positive-slippage recipient ([4]/[5]), expected system/ATA/token programs ([6..9]), and
 *   taker's source/destination ATAs (`w` at [12]/[13]).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { ATA_PROGRAM, COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import type { AccountRole, Ix, Rpc } from "@upb/solana/types";
import { type TakerAccounts, tokenProgramOf } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { onlyTakerSigns, readU64, startsWith } from "../instruction";
import { MAX_LOOKUP_TABLES } from "../route";
import {
  LIQUIDMESH_ROUTER_PROGRAM,
  LIQUIDMESH_SHARED_ALT,
  LIQUIDMESH_SWAP_DISCRIMINATOR,
  MAX_V0_TRANSACTION_BYTES,
  MAX_V1_ACCOUNTS,
  MAX_V1_INSTRUCTIONS,
  MAX_V1_TRANSACTION_BYTES,
  SWAP_ACCOUNTS,
  SWAP_DATA,
} from "./program";

export interface UnpackedSwap {
  readonly swap: Ix;
  readonly lookupTables: Address[];
  readonly minReturn: Raw;
}

export type UnpackResult =
  | { ok: true; unpacked: UnpackedSwap }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): UnpackResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

interface Key {
  address: Address;
  role: AccountRole;
}

function staticKeyRoles(
  staticAccounts: readonly Address[],
  header: {
    numSignerAccounts: number;
    numReadonlySignerAccounts: number;
    numReadonlyNonSignerAccounts: number;
  },
): Key[] {
  const signers = header.numSignerAccounts;
  const writableSigners = signers - header.numReadonlySignerAccounts;
  const writableEnd = staticAccounts.length - header.numReadonlyNonSignerAccounts;
  return staticAccounts.map((addr, i) => {
    const signer = i < signers;
    const writable = signer ? i < writableSigners : i < writableEnd;
    return { address: addr, role: signer ? (writable ? "ws" : "rs") : writable ? "w" : "r" };
  });
}

function discardable(program: Address, data: Uint8Array): boolean {
  if (program === COMPUTE_BUDGET_PROGRAM) return true;
  return (
    program === ATA_PROGRAM && (data.length === 0 || (data.length === 1 && (data[0] ?? 2) <= 1))
  );
}

type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;

function decodeWire(bytes: Uint8Array): DecodedMessage | null {
  try {
    const [tx, txEnd] = getTransactionDecoder().read(bytes, 0);
    if (txEnd !== bytes.length || Object.keys(tx.signatures).length !== 1) return null;
    const [msg, msgEnd] = getCompiledTransactionMessageDecoder().read(tx.messageBytes, 0);
    if (msgEnd !== tx.messageBytes.length) return null;
    return msg;
  } catch {
    return null;
  }
}

interface RawInstruction {
  readonly programIndex: number;
  readonly accountIndices: readonly number[];
  readonly data: Uint8Array;
}

async function resolveMessage(
  msg: DecodedMessage,
  bytesLen: number,
  taker: Address,
  reads: Pick<Rpc, "getMultipleAccounts">,
): Promise<{ keys: Key[]; tables: Address[]; instructions: RawInstruction[] } | UnpackResult> {
  if (msg.version !== 0 && msg.version !== 1) return bad("message_version");
  if (msg.version === 0 && bytesLen > MAX_V0_TRANSACTION_BYTES) return bad("v0_size");
  if (msg.header.numSignerAccounts !== 1 || msg.staticAccounts[0] !== taker) {
    return bad("signer");
  }
  const baseKeys = staticKeyRoles(msg.staticAccounts, msg.header);
  if (msg.version === 1) {
    if (bytesLen > MAX_V1_TRANSACTION_BYTES) return bad("v1_size");
    if ((msg.configMask & ~0x1f) !== 0) return bad("v1_config_mask");
    if (msg.staticAccounts.length > MAX_V1_ACCOUNTS) return bad("v1_accounts");
    if (
      msg.instructionHeaders.length > MAX_V1_INSTRUCTIONS ||
      msg.instructionHeaders.length !== msg.instructionPayloads.length
    ) {
      return bad("v1_instructions");
    }
    const instructions: RawInstruction[] = msg.instructionHeaders.map((hdr, i) => {
      const payload = msg.instructionPayloads[i];
      return {
        programIndex: hdr.programAccountIndex,
        accountIndices: payload?.instructionAccountIndices ?? [],
        data: new Uint8Array(payload?.instructionData ?? []),
      };
    });
    return { keys: baseKeys, tables: [LIQUIDMESH_SHARED_ALT], instructions };
  }
  const lookups = msg.addressTableLookups ?? [];
  if (lookups.length > MAX_LOOKUP_TABLES) return bad("lookup_tables");
  const tables = lookups.map((l) => l.lookupTableAddress);
  const writable: Key[] = [];
  const readonly: Key[] = [];
  if (tables.length > 0) {
    let resolved: Awaited<ReturnType<typeof fetchLookupTables>>;
    try {
      resolved = await fetchLookupTables(reads, tables);
    } catch {
      return { ok: false, status: "unavailable", reason: "lookup_table_read" };
    }
    for (const [i, lookup] of lookups.entries()) {
      const table = resolved[i];
      if (table === null || table === undefined) {
        return { ok: false, status: "unavailable", reason: "lookup_table_missing" };
      }
      for (const [indexes, into, role] of [
        [lookup.writableIndexes, writable, "w"],
        [lookup.readonlyIndexes, readonly, "r"],
      ] as const) {
        for (const idx of indexes) {
          const addr = table.addresses[idx];
          if (addr === undefined) return bad("lookup_index");
          into.push({ address: addr, role });
        }
      }
    }
  }
  const instructions: RawInstruction[] = msg.instructions.map((ix) => ({
    programIndex: ix.programAddressIndex,
    accountIndices: ix.accountIndices ?? [],
    data: new Uint8Array(ix.data ?? []),
  }));
  return { keys: [...baseKeys, ...writable, ...readonly], tables, instructions };
}

function checkSwapStructure(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
): { ok: true; minReturn: Raw } | { ok: false; reason: string } {
  const { data } = swap;
  if (!startsWith(data, LIQUIDMESH_SWAP_DISCRIMINATOR) || data.length < SWAP_DATA.minLength) {
    return { ok: false, reason: "swap_discriminator" };
  }
  const A = SWAP_ACCOUNTS;
  if (swap.accounts.length < A.minCount) return { ok: false, reason: "swap_accounts_length" };
  if (swap.accounts[A.taker]?.address !== accounts.taker || swap.accounts[A.taker]?.role !== "ws") {
    return { ok: false, reason: "swap_taker" };
  }
  if (!onlyTakerSigns(swap, accounts.taker)) return { ok: false, reason: "swap_signer" };
  const isReadonly = (idx: number, expected: Address): boolean => {
    const meta = swap.accounts[idx];
    return meta?.address === expected && meta.role === "r";
  };
  if (swap.accounts[A.inputMint]?.role !== "r" || swap.accounts[A.outputMint]?.role !== "r") {
    return { ok: false, reason: "swap_mints" };
  }
  if (!isReadonly(A.commissionRecipient, LIQUIDMESH_ROUTER_PROGRAM)) {
    return { ok: false, reason: "commission_recipient" };
  }
  if (!isReadonly(A.posSlippageRecipient, LIQUIDMESH_ROUTER_PROGRAM)) {
    return { ok: false, reason: "pos_slippage_recipient" };
  }
  const sellProg = tokenProgramOf(request.sell);
  const buyProg = tokenProgramOf(request.buy);
  if (
    sellProg === null ||
    buyProg === null ||
    !isReadonly(A.inputTokenProgram, sellProg) ||
    !isReadonly(A.outputTokenProgram, buyProg) ||
    !isReadonly(A.ataProgram, ATA_PROGRAM) ||
    !isReadonly(A.systemProgram, SYSTEM_PROGRAM) ||
    !isReadonly(A.routerProgram, LIQUIDMESH_ROUTER_PROGRAM)
  ) {
    return { ok: false, reason: "swap_programs" };
  }
  const src = swap.accounts[A.sourceAccount];
  const dst = swap.accounts[A.destinationAccount];
  if (src?.address !== accounts.source || src.role !== "w") {
    return { ok: false, reason: "swap_source" };
  }
  if (dst?.address !== accounts.destination || dst.role !== "w") {
    return { ok: false, reason: "swap_destination" };
  }
  const minReturn = readU64(data, SWAP_DATA.minReturn);
  if (minReturn === null) return { ok: false, reason: "swap_data" };
  return { ok: true, minReturn: raw(minReturn) };
}

/** Decodes v0 or V1 wire bytes and validates the single LiquidMesh router swap instruction. */
export async function unpackLiquidMeshTransaction(
  bytes: Uint8Array,
  request: QuoteRequest,
  accounts: TakerAccounts,
  reads: Pick<Rpc, "getMultipleAccounts">,
): Promise<UnpackResult> {
  const msg = decodeWire(bytes);
  if (msg === null) return bad("transaction");
  const resolved = await resolveMessage(msg, bytes.length, accounts.taker, reads);
  if (!("keys" in resolved)) return resolved;

  let swap: Ix | null = null;
  for (const ix of resolved.instructions) {
    const program = resolved.keys[ix.programIndex]?.address;
    if (program === undefined) return bad("program_index");
    if (program !== LIQUIDMESH_ROUTER_PROGRAM) {
      if (discardable(program, ix.data)) continue;
      return bad("unexpected_instruction");
    }
    if (swap !== null) return bad("second_swap");
    const metas: Key[] = [];
    for (const idx of ix.accountIndices) {
      const key = resolved.keys[idx];
      if (key === undefined) return bad("account_index");
      metas.push(key);
    }
    swap = { programAddress: program, accounts: metas, data: ix.data };
  }
  if (swap === null) return bad("swap_instruction");
  const checked = checkSwapStructure(swap, request, accounts);
  if (!checked.ok) return bad(checked.reason);
  return {
    ok: true,
    unpacked: { swap, lookupTables: resolved.tables, minReturn: checked.minReturn },
  };
}
