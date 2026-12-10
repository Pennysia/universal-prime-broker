/**
 * Exact-bytes verification of what the wallet returns (design 3.5 submit, AGENTS rule 4). The
 * signed transaction must be exactly: shortvec signature count 1 (one byte, 0x01), one 64-byte
 * signature, then the very message bytes we stored. Anything else (a second signature,
 * trailing bytes, one changed byte) is message_mismatch; a signature that does not verify
 * against the wallet's ed25519 key over those bytes is signature_invalid.
 *
 * Verification uses kit's WebCrypto Ed25519 (crypto.subtle in Node 22), because tx/ may not
 * import `node:` modules (rules test, tx-no-io).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from "@solana/kit";
import { refuse } from "./refuse";

export const SIGNATURE_BYTES = 64;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The stored message must name `wallet` as its only signer (our own bytes: a server bug if not). */
function assertSigner(stored: Uint8Array, wallet: Address): void {
  let ok = false;
  try {
    const m = getCompiledTransactionMessageDecoder().decode(stored);
    ok = m.header.numSignerAccounts === 1 && m.staticAccounts[0] === wallet;
  } catch {
    ok = false;
  }
  if (!ok) throw refuse("message_mismatch", "signer");
}

/** Returns the wallet's signature when `signed` is exactly [1, signature, stored]. */
export async function verifySigned(
  signed: Uint8Array,
  stored: Uint8Array,
  wallet: Address,
): Promise<Uint8Array> {
  if (signed[0] !== 1) throw refuse("message_mismatch", "signature_count");
  if (signed.length !== 1 + SIGNATURE_BYTES + stored.length) {
    throw refuse("message_mismatch", "length");
  }
  if (!sameBytes(signed.subarray(1 + SIGNATURE_BYTES), stored)) {
    throw refuse("message_mismatch", "message");
  }
  assertSigner(stored, wallet);
  const signature = signed.slice(1, 1 + SIGNATURE_BYTES);
  let valid = false;
  try {
    const key = await getPublicKeyFromAddress(wallet);
    valid = await verifySignature(key, signatureBytes(signature), stored);
  } catch {
    valid = false;
  }
  if (!valid) throw refuse("signature_invalid", "signature");
  return signature;
}
