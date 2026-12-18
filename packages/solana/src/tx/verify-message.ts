/** Pure Ed25519 off-chain message signature verifier for Solana wallet pubkeys (no I/O). */
import { getPublicKeyFromAddress, signatureBytes, verifySignature } from "@solana/kit";
import { base58Decode } from "@upb/core/model/base58";
import type { Address } from "../types";

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Verifies a 64-byte base58 or base64 Ed25519 signature over raw UTF-8 message bytes. */
export async function verifyWalletMessageSignature(
  wallet: Address,
  message: Uint8Array,
  sigText: string,
): Promise<boolean> {
  const trimmed = sigText.trim();
  if (trimmed.length === 0) return false;
  let rawSig = base58Decode(trimmed);
  if (rawSig === null || rawSig.length !== 64) {
    if (trimmed.length % 4 === 0 && STRICT_BASE64_RE.test(trimmed)) {
      try {
        const buf = Buffer.from(trimmed, "base64");
        rawSig = buf.length === 64 ? new Uint8Array(buf) : null;
      } catch {
        rawSig = null;
      }
    } else {
      rawSig = null;
    }
  }
  if (rawSig === null || rawSig.length !== 64) return false;
  try {
    const key = await getPublicKeyFromAddress(wallet);
    return await verifySignature(key, signatureBytes(rawSig), message);
  } catch {
    return false;
  }
}
