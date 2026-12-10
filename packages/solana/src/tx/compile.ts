/**
 * v0 compilation with lookup tables resolved from the chain by us (design 3.5). A key may be
 * loaded from a table only when it is not a signer, not an invoked program and not in
 * `keepStatic`; the composer keeps every account of every non-swap instruction static (the
 * wallet, both guarded accounts, the wSOL ATA, the memory PDAs, the tip account, mints and
 * programs), so a loaded key can only ever be one the swap alone uses.
 *
 * Static keys: the payer, other writable signers, readonly signers, writable non-signers,
 * readonly non-signers, each group in order of first use. Loaded keys follow: every table's
 * writable keys, then every table's readonly keys, tables in the order given.
 */
import {
  type Address,
  getCompiledTransactionMessageEncoder,
  type V0CompiledTransactionMessage,
} from "@solana/kit";
import { MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import type { Ix } from "../types";
import { refuse } from "./refuse";

const MAX_ACCOUNTS = 256;

/** A lookup table's contents as read from the chain (never as a provider sent them). */
export interface ResolvedTable {
  address: Address;
  addresses: readonly Address[];
  /** A table being deactivated may stop resolving before the order lands: never load from it. */
  deactivated: boolean;
}

export interface CompileInput {
  payer: Address;
  instructions: readonly Ix[];
  /** base58 recent blockhash. */
  blockhash: string;
  tables: readonly ResolvedTable[];
  keepStatic: Iterable<Address>;
}

export interface Compiled {
  /** The message bytes the wallet signs and the order stores. */
  message: Uint8Array;
  staticKeys: Address[];
  loadedWritable: Address[];
  loadedReadonly: Address[];
}

interface Entry {
  signer: boolean;
  writable: boolean;
  invoked: boolean;
  order: number;
}

function collect(payer: Address, instructions: readonly Ix[]): Map<Address, Entry> {
  const map = new Map<Address, Entry>();
  const touch = (address: Address, patch: Partial<Entry>) => {
    const was = map.get(address) ?? {
      signer: false,
      writable: false,
      invoked: false,
      order: map.size,
    };
    map.set(address, {
      signer: was.signer || (patch.signer ?? false),
      writable: was.writable || (patch.writable ?? false),
      invoked: was.invoked || (patch.invoked ?? false),
      order: was.order,
    });
  };
  touch(payer, { signer: true, writable: true });
  for (const ix of instructions) {
    touch(ix.programAddress, { invoked: true });
    for (const a of ix.accounts) {
      touch(a.address, { signer: a.role.endsWith("s"), writable: a.role.startsWith("w") });
    }
  }
  return map;
}

/** First active table (and first index in it, below 256) holding `address`. */
function findInTables(tables: readonly ResolvedTable[], address: Address) {
  for (const [t, table] of tables.entries()) {
    if (table.deactivated) continue;
    const index = table.addresses.indexOf(address);
    if (index >= 0 && index < MAX_ACCOUNTS) return { t, index };
  }
  return null;
}

export function compileV0(input: CompileInput): Compiled {
  const { payer, instructions, tables } = input;
  const keep = new Set(input.keepStatic);
  const entries = collect(payer, instructions);
  const statics: [Address, Entry][] = [];
  const loaded = tables.map(() => ({
    writable: [] as { address: Address; index: number }[],
    readonly: [] as { address: Address; index: number }[],
  }));
  for (const [address, entry] of entries) {
    const found =
      entry.signer || entry.invoked || keep.has(address) ? null : findInTables(tables, address);
    const slot = found === null ? undefined : loaded[found.t];
    if (found === null || slot === undefined) {
      statics.push([address, entry]);
    } else {
      (entry.writable ? slot.writable : slot.readonly).push({ address, index: found.index });
    }
  }
  const group = ([address, e]: [Address, Entry]) =>
    address === payer ? 0 : e.signer ? (e.writable ? 1 : 2) : e.writable ? 3 : 4;
  statics.sort((a, b) => group(a) - group(b) || a[1].order - b[1].order);
  const staticKeys = statics.map(([address]) => address);
  const loadedWritable = loaded.flatMap((l) => l.writable.map((k) => k.address));
  const loadedReadonly = loaded.flatMap((l) => l.readonly.map((k) => k.address));
  const keys = [...staticKeys, ...loadedWritable, ...loadedReadonly];
  if (keys.length > MAX_ACCOUNTS) throw refuse("offer_unavailable", "too_many_accounts");
  const indexOf = new Map(keys.map((k, i) => [k, i]));
  const at = (address: Address) => indexOf.get(address) ?? -1;

  const compiled: V0CompiledTransactionMessage & { lifetimeToken: string } = {
    version: 0,
    header: {
      numSignerAccounts: statics.filter(([, e]) => e.signer).length,
      numReadonlySignerAccounts: statics.filter(([, e]) => e.signer && !e.writable).length,
      numReadonlyNonSignerAccounts: statics.filter(([, e]) => !e.signer && !e.writable).length,
    },
    staticAccounts: staticKeys,
    lifetimeToken: input.blockhash,
    instructions: instructions.map((ix) => ({
      programAddressIndex: at(ix.programAddress),
      accountIndices: ix.accounts.map((a) => at(a.address)),
      data: ix.data,
    })),
    addressTableLookups: tables.flatMap((table, t) => {
      const l = loaded[t];
      if (l === undefined || l.writable.length + l.readonly.length === 0) return [];
      return [
        {
          lookupTableAddress: table.address,
          writableIndexes: l.writable.map((k) => k.index),
          readonlyIndexes: l.readonly.map((k) => k.index),
        },
      ];
    }),
  };
  const message = Uint8Array.from(getCompiledTransactionMessageEncoder().encode(compiled));
  // The packet limit: 1 + 64 + message bytes must fit.
  if (1 + 64 + message.length > MAX_TRANSACTION_BYTES) {
    throw refuse("offer_unavailable", "transaction_too_large", { bytes: 65 + message.length });
  }
  return { message, staticKeys, loadedWritable, loadedReadonly };
}

/** Every account of every instruction except the swap: these must stay static. */
export function staticPolicyKeys(instructions: readonly Ix[], swap: Ix): Set<Address> {
  const out = new Set<Address>();
  for (const ix of instructions) {
    if (ix === swap) continue;
    out.add(ix.programAddress);
    for (const a of ix.accounts) out.add(a.address);
  }
  return out;
}
