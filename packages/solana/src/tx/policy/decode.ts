/**
 * Decodes our stored v0 message into typed top-level instructions (design 3.5 policy). Every
 * instruction must be one of the exact shapes the composer writes, or an instruction of a
 * program some enabled provider declared as a swap program; anything else (an unknown
 * program, another instruction of a known program, extra or missing accounts or data bytes)
 * is refused. The message must re-encode to the same bytes, and every key is marked static or
 * loaded, so a loaded key fails every equality check the value rules make (`is`).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  type V0CompiledTransactionMessage,
} from "@solana/kit";
import { ApiError } from "@upb/core/model/errors";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "../../constants";
import type { SwapProgramRule } from "../../types";
import { ATA_CREATE_IDEMPOTENT, BUDGET_IX, SYSTEM_TRANSFER, TOKEN_IX } from "../builders";
import type { ResolvedTable } from "../compile";
import {
  type MemoryId,
  readAssertTokenDelta,
  readMemoryClose,
  readMemoryWrite,
} from "../lighthouse";
import { refuse } from "../refuse";

export interface Key {
  address: Address;
  /** False for a key loaded from a lookup table. */
  static: boolean;
  signer: boolean;
  writable: boolean;
}

/** True only for a static key equal to `address`: a table-loaded key never matches. */
export function is(key: Key, address: Address | null): boolean {
  return key.static && address !== null && key.address === address;
}

export type Decoded =
  | { kind: "budget_limit"; units: number }
  | { kind: "budget_price"; microLamportsPerCu: bigint }
  | { kind: "ata_create"; payer: Key; ata: Key; owner: Key; mint: Key; tokenProgram: Key }
  | { kind: "sol_transfer"; from: Key; to: Key; lamports: bigint }
  | {
      kind: "token_transfer";
      program: Address;
      source: Key;
      destination: Key;
      authority: Key;
      amount: bigint;
      mint: Key | null;
      decimals: number | null;
    }
  | { kind: "sync_native"; program: Address; account: Key }
  | { kind: "close_account"; program: Address; account: Key; destination: Key; owner: Key }
  | { kind: "guard_write"; id: MemoryId; bump: number; payer: Key; memory: Key; source: Key }
  | { kind: "guard_assert"; memory: Key; account: Key; value: bigint }
  | { kind: "guard_close"; id: MemoryId; bump: number; payer: Key; memory: Key }
  | { kind: "swap"; program: Address; accounts: Key[]; data: Uint8Array };

export interface DecodedMessage {
  header: { signers: number; readonlySigners: number; readonlyNonSigners: number };
  blockhash: string;
  /** Static keys, then loaded writable, then loaded readonly. */
  keys: Key[];
  instructions: Decoded[];
}

type V0Message = V0CompiledTransactionMessage & { lifetimeToken: string };

const malformed = (reason: string) => refuse("policy_refused", reason);

function u32(data: Uint8Array, at: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

function u64(data: Uint8Array, at: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(at, true);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function resolveKeys(m: V0Message, tables: readonly ResolvedTable[]): Key[] {
  const { numSignerAccounts: s, numReadonlySignerAccounts: rs } = m.header;
  const ro = m.header.numReadonlyNonSignerAccounts;
  const n = m.staticAccounts.length;
  if (s < 1 || rs > s || s + ro > n) throw malformed("header");
  const keys: Key[] = m.staticAccounts.map((address, i) => ({
    address,
    static: true,
    signer: i < s,
    writable: i < s ? i < s - rs : i < n - ro,
  }));
  const lookups = m.addressTableLookups ?? [];
  const load = (writable: boolean) => {
    for (const l of lookups) {
      const table = tables.find((t) => t.address === l.lookupTableAddress);
      if (table === undefined) throw malformed("unknown_table");
      for (const i of writable ? l.writableIndexes : l.readonlyIndexes) {
        const address = table.addresses[i];
        if (address === undefined) throw malformed("table_index");
        keys.push({ address, static: false, signer: false, writable });
      }
    }
  };
  load(true);
  load(false);
  if (new Set(keys.map((k) => k.address)).size !== keys.length) throw malformed("duplicate_key");
  return keys;
}

type Accounts = (count: number) => Key[];

function decodeKnown(program: Address, data: Uint8Array, accounts: Accounts): Decoded | null {
  const tag = data[0];
  if (program === COMPUTE_BUDGET_PROGRAM) {
    if (tag === BUDGET_IX.setComputeUnitLimit && data.length === 5) {
      accounts(0);
      return { kind: "budget_limit", units: u32(data, 1) };
    }
    if (tag === BUDGET_IX.setComputeUnitPrice && data.length === 9) {
      accounts(0);
      return { kind: "budget_price", microLamportsPerCu: u64(data, 1) };
    }
    return null;
  }
  if (program === ATA_PROGRAM) {
    if (data.length !== 1 || tag !== ATA_CREATE_IDEMPOTENT) return null;
    const [payer, ata, owner, mint, system, tokenProgram] = accounts(6);
    if (!payer || !ata || !owner || !mint || !system || !tokenProgram) return null;
    if (!is(system, SYSTEM_PROGRAM)) return null;
    return { kind: "ata_create", payer, ata, owner, mint, tokenProgram };
  }
  if (program === SYSTEM_PROGRAM) {
    if (data.length !== 12 || u32(data, 0) !== SYSTEM_TRANSFER) return null;
    const [from, to] = accounts(2);
    return from && to ? { kind: "sol_transfer", from, to, lamports: u64(data, 4) } : null;
  }
  if (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) {
    if (tag === TOKEN_IX.transfer && data.length === 9) {
      const [source, destination, authority] = accounts(3);
      if (!source || !destination || !authority) return null;
      return {
        kind: "token_transfer",
        program,
        source,
        destination,
        authority,
        amount: u64(data, 1),
        mint: null,
        decimals: null,
      };
    }
    if (tag === TOKEN_IX.transferChecked && data.length === 10) {
      const [source, mint, destination, authority] = accounts(4);
      const decimals = data[9];
      if (!source || !mint || !destination || !authority || decimals === undefined) return null;
      return {
        kind: "token_transfer",
        program,
        source,
        destination,
        authority,
        amount: u64(data, 1),
        mint,
        decimals,
      };
    }
    if (data.length !== 1) return null;
    if (tag === TOKEN_IX.syncNative) {
      const [account] = accounts(1);
      return account ? { kind: "sync_native", program, account } : null;
    }
    if (tag === TOKEN_IX.closeAccount) {
      const [account, destination, owner] = accounts(3);
      if (!account || !destination || !owner) return null;
      return { kind: "close_account", program, account, destination, owner };
    }
    return null;
  }
  if (program === LIGHTHOUSE_PROGRAM) return decodeLighthouse(data, accounts);
  return null;
}

function decodeLighthouse(data: Uint8Array, accounts: Accounts): Decoded | null {
  const write = readMemoryWrite(data);
  if (write !== null) {
    const [self, system, payer, memory, source] = accounts(5);
    if (!self || !system || !payer || !memory || !source) return null;
    if (!is(self, LIGHTHOUSE_PROGRAM) || !is(system, SYSTEM_PROGRAM)) return null;
    return { kind: "guard_write", ...write, payer, memory, source };
  }
  const value = readAssertTokenDelta(data);
  if (value !== null) {
    const [memory, account] = accounts(2);
    return memory && account ? { kind: "guard_assert", memory, account, value } : null;
  }
  const close = readMemoryClose(data);
  if (close !== null) {
    const [self, payer, memory] = accounts(3);
    if (!self || !payer || !memory || !is(self, LIGHTHOUSE_PROGRAM)) return null;
    return { kind: "guard_close", ...close, payer, memory };
  }
  return null;
}

export function decodeMessage(
  message: Uint8Array,
  tables: readonly ResolvedTable[],
  rules: readonly SwapProgramRule[],
): DecodedMessage {
  let decoded: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    decoded = getCompiledTransactionMessageDecoder().decode(message);
    const again = getCompiledTransactionMessageEncoder().encode(decoded);
    if (!sameBytes(Uint8Array.from(again), message)) throw malformed("non_canonical");
  } catch (error) {
    throw error instanceof ApiError ? error : malformed("malformed");
  }
  if (decoded.version !== 0) throw malformed("not_v0");
  const m: V0Message = decoded;
  const keys = resolveKeys(m, tables);
  const swapPrograms = new Set(rules.map((r) => r.program));
  const instructions = m.instructions.map((ix, position): Decoded => {
    const program = keys[ix.programAddressIndex];
    if (program === undefined || !program.static) throw malformed("program_index");
    const indices = ix.accountIndices ?? [];
    const list = indices.map((i) => {
      const key = keys[i];
      if (key === undefined) throw malformed("account_index");
      return key;
    });
    const data = Uint8Array.from(ix.data ?? []);
    if (swapPrograms.has(program.address)) {
      return { kind: "swap", program: program.address, accounts: list, data };
    }
    const accounts: Accounts = (count) => {
      if (list.length !== count) throw malformed("account_count");
      return list;
    };
    const known = decodeKnown(program.address, data, accounts);
    if (known === null) {
      throw refuse("policy_refused", "unknown_instruction", {
        program: program.address,
        position,
      });
    }
    return known;
  });
  return {
    header: {
      signers: m.header.numSignerAccounts,
      readonlySigners: m.header.numReadonlySignerAccounts,
      readonlyNonSigners: m.header.numReadonlyNonSignerAccounts,
    },
    blockhash: m.lifetimeToken,
    keys,
    instructions,
  };
}
