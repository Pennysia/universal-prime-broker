/**
 * Shape checks for the base64 transactions on the wire: canonical base64, at most one packet,
 * one signature slot and a v0 message that requires exactly one signer (the wallet). The
 * server still compares the message byte for byte with the one it built; this only refuses
 * what can never be right before it gets that far.
 */

/** The largest transaction Solana accepts (one packet). */
export const MAX_TRANSACTION_BYTES = 1232;
const SIGNATURE_BYTES = 64;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** 4/3 of the largest transaction, rounded up to whole base64 quanta. */
const MAX_BASE64_LENGTH = Math.ceil(MAX_TRANSACTION_BYTES / 3) * 4;

/** Strict, canonical base64 to bytes; null for anything else. Callers bound the length. */
export function decodeBase64(text: string): Uint8Array | null {
  if (!BASE64.test(text)) return null;
  const binary = atob(text);
  if (btoa(binary) !== text) return null;
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export type SignatureSlot = "empty" | "signed";

/**
 * True when `text` is a v0 transaction with one signature slot, one required signer and the
 * slot in the given state (empty: all zero bytes, as in a build ticket).
 */
export function isSingleSignerTransaction(text: string, slot: SignatureSlot): boolean {
  if (text.length > MAX_BASE64_LENGTH) return false;
  const bytes = decodeBase64(text);
  if (bytes === null || bytes.length > MAX_TRANSACTION_BYTES) return false;
  // shortvec signature count, 64-byte slot, version prefix 0x80 (v0), required signatures.
  const messageAt = 1 + SIGNATURE_BYTES;
  if (bytes.length < messageAt + 4 || bytes[0] !== 1) return false;
  if (bytes[messageAt] !== 0x80 || bytes[messageAt + 1] !== 1) return false;
  const empty = bytes.subarray(1, messageAt).every((byte) => byte === 0);
  return slot === "empty" ? empty : !empty;
}
