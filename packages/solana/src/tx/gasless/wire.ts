/**
 * Shared v0 message and wire-transaction helpers for Kora gasless policy and client.
 * Zero node: imports and zero direct I/O (tx-no-io compliant).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  type V0CompiledTransactionMessage,
} from "@solana/kit";
import { MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import type { ResolvedTable } from "../compile";

export const SIGNATURE_LEN = 64;
export const BASE_FEE_PER_SIGNER = 5_000n;

export interface ResolvedKey {
  address: Address;
  static: boolean;
  signer: boolean;
  writable: boolean;
}

export type V0Msg = V0CompiledTransactionMessage & { lifetimeToken: string };

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function isZeroSig(sig: Uint8Array): boolean {
  return sig.every((b) => b === 0);
}

export function u32le(data: Uint8Array, offset: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}

export function u64le(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export function decodeBase64(text: string): Uint8Array | null {
  if (text.length === 0 || text.length % 4 !== 0 || !BASE64_PATTERN.test(text)) return null;
  try {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export interface ParsedWireTx {
  sigCount: number;
  signatures: Uint8Array[];
  message: Uint8Array;
  feePayer: Address;
}

export function parseWireTx(txBase64: string): ParsedWireTx | null {
  const bytes = decodeBase64(txBase64);
  if (bytes === null || bytes.length === 0 || bytes.length > MAX_TRANSACTION_BYTES) return null;
  const sigCount = bytes[0];
  if (sigCount === undefined || sigCount < 1 || sigCount > 16) return null;
  const msgOffset = 1 + sigCount * SIGNATURE_LEN;
  if (msgOffset >= bytes.length) return null;
  const signatures: Uint8Array[] = [];
  for (let i = 0; i < sigCount; i += 1) {
    signatures.push(bytes.slice(1 + i * SIGNATURE_LEN, 1 + (i + 1) * SIGNATURE_LEN));
  }
  const message = bytes.slice(msgOffset);
  try {
    const decoded = getCompiledTransactionMessageDecoder().decode(message);
    if (decoded.header.numSignerAccounts !== sigCount) return null;
    const feePayer = decoded.staticAccounts[0];
    if (feePayer === undefined) return null;
    return { sigCount, signatures, message, feePayer };
  } catch {
    return null;
  }
}

/** Extracts a v0 compiled message from either raw v0 message bytes or a wire transaction. */
export function extractV0Message(
  tx: Uint8Array,
): { message: Uint8Array; wireSigCount: number | null } | null {
  if (tx.length === 0 || tx.length > MAX_TRANSACTION_BYTES) return null;
  const first = tx[0];
  if (first === undefined) return null;
  if (first === 0x80) return { message: tx, wireSigCount: null };
  if (first >= 1 && first <= 16) {
    const offset = 1 + first * SIGNATURE_LEN;
    if (offset >= tx.length || tx[offset] !== 0x80) return null;
    return { message: tx.subarray(offset), wireSigCount: first };
  }
  return null;
}

export function decodeCanonicalV0(
  message: Uint8Array,
): { ok: true; msg: V0Msg } | { ok: false; kind: "malformed" | "non_canonical" } {
  let decoded: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    decoded = getCompiledTransactionMessageDecoder().decode(message);
    const reencoded = Uint8Array.from(getCompiledTransactionMessageEncoder().encode(decoded));
    if (!sameBytes(reencoded, message)) return { ok: false, kind: "non_canonical" };
  } catch {
    return { ok: false, kind: "malformed" };
  }
  if (decoded.version !== 0) return { ok: false, kind: "malformed" };
  return { ok: true, msg: decoded };
}

export function resolveMessageKeys(
  m: V0Msg,
  tables: readonly ResolvedTable[],
): ResolvedKey[] | null {
  const { numSignerAccounts: s, numReadonlySignerAccounts: rs } = m.header;
  const ro = m.header.numReadonlyNonSignerAccounts;
  const n = m.staticAccounts.length;
  if (s < 1 || rs > s || s + ro > n) return null;
  const keys: ResolvedKey[] = m.staticAccounts.map((address, i) => ({
    address,
    static: true,
    signer: i < s,
    writable: i < s ? i < s - rs : i < n - ro,
  }));
  const lookups = m.addressTableLookups ?? [];
  for (const writable of [true, false]) {
    for (const l of lookups) {
      const table = tables.find((t) => t.address === l.lookupTableAddress);
      if (table === undefined) return null;
      for (const idx of writable ? l.writableIndexes : l.readonlyIndexes) {
        const address = table.addresses[idx];
        if (address === undefined) return null;
        keys.push({ address, static: false, signer: false, writable });
      }
    }
  }
  if (new Set(keys.map((k) => k.address)).size !== keys.length) return null;
  return keys;
}
