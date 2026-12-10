/**
 * Instructions as providers send them (`{programId, accounts: [{pubkey, isSigner, isWritable}],
 * data: base64}`, the shape Jupiter and Raptor share) → our `Ix`. Anything malformed is null:
 * a bad address, a non-boolean flag, non-canonical base64 or more accounts than a transaction
 * can hold.
 */
import { type Address, address } from "@solana/kit";
import { isAddress, type Mint, mint } from "@upb/core/model/amount";
import type { AccountRole, Ix } from "@upb/solana/types";

/** The most account metas one instruction may list (a v0 message holds at most 256 keys). */
export const MAX_IX_ACCOUNTS = 64;
/** A transaction is at most 1,232 bytes, so no instruction's data can be larger. */
export const MAX_IX_DATA_BYTES = 1_232;

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asAddress(value: unknown): Address | null {
  return typeof value === "string" && isAddress(value) ? address(value) : null;
}

export function asMint(value: unknown): Mint | null {
  return typeof value === "string" && isAddress(value) ? mint(value) : null;
}

/** String equality across branded address types (Address, Mint, Wallet). */
export function sameKey(a: string | undefined, b: string): boolean {
  return a === b;
}

/** Strict base64 → bytes; null when not canonical. */
export function decodeBase64(text: unknown, maxBytes = MAX_IX_DATA_BYTES): Uint8Array | null {
  if (typeof text !== "string" || !BASE64.test(text)) return null;
  if ((text.length / 4) * 3 > maxBytes + 2) return null;
  const bytes = new Uint8Array(Buffer.from(text, "base64"));
  return bytes.length <= maxBytes ? bytes : null;
}

function role(isSigner: boolean, isWritable: boolean): AccountRole {
  if (isSigner) return isWritable ? "ws" : "rs";
  return isWritable ? "w" : "r";
}

export function parseIx(value: unknown): Ix | null {
  const ix = asRecord(value);
  if (ix === null) return null;
  const programAddress = asAddress(ix["programId"]);
  const data = decodeBase64(ix["data"]);
  const metas = ix["accounts"];
  if (programAddress === null || data === null || !Array.isArray(metas)) return null;
  if (metas.length > MAX_IX_ACCOUNTS) return null;
  const accounts: Ix["accounts"] = [];
  for (const item of metas) {
    const meta = asRecord(item);
    const pubkey = asAddress(meta?.["pubkey"]);
    const isSigner = meta?.["isSigner"];
    const isWritable = meta?.["isWritable"];
    if (pubkey === null || typeof isSigner !== "boolean" || typeof isWritable !== "boolean") {
      return null;
    }
    accounts.push({ address: pubkey, role: role(isSigner, isWritable) });
  }
  return { programAddress, accounts, data };
}

/** True when the first bytes of `data` are `prefix`. */
export function startsWith(data: Uint8Array, prefix: Uint8Array): boolean {
  if (data.length < prefix.length) return false;
  return prefix.every((byte, i) => data[i] === byte);
}

export function hexBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new RangeError("hexBytes: not lowercase hex");
  return new Uint8Array(Buffer.from(hex, "hex"));
}

/** Little-endian u64 / u16 at `at`; null when out of range. */
export function readU64(data: Uint8Array, at: number): bigint | null {
  if (at < 0 || at + 8 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(at, true);
}

export function readU16(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 2 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(at, true);
}

/** Only the taker signs: true when exactly the taker is marked as a signer, if at all. */
export function onlyTakerSigns(ix: Ix, taker: Address): boolean {
  return ix.accounts.every((a) => !a.role.endsWith("s") || a.address === taker);
}
