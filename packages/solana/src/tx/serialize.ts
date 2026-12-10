/**
 * Our own serialization of the transaction (design 3.5, AGENTS rule 4): the ticket carries the
 * stored message with one empty signature slot, and on submit we send the wallet's signature
 * followed by the message we stored, never the bytes the client returned.
 *
 *   wire = shortvec(1) = 0x01 · signature (64 bytes) · message
 */
import { MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import { refuse } from "./refuse";
import { SIGNATURE_BYTES } from "./verify-signed";

function wire(signature: Uint8Array, message: Uint8Array): Uint8Array {
  if (signature.length !== SIGNATURE_BYTES) throw refuse("signature_invalid", "signature_length");
  if (message.length === 0 || 1 + SIGNATURE_BYTES + message.length > MAX_TRANSACTION_BYTES) {
    throw refuse("message_mismatch", "message_length");
  }
  const out = new Uint8Array(1 + SIGNATURE_BYTES + message.length);
  out[0] = 1;
  out.set(signature, 1);
  out.set(message, 1 + SIGNATURE_BYTES);
  return out;
}

/** What the wallet is asked to sign (and what the build simulates): an empty signature slot. */
export function unsignedTransaction(message: Uint8Array): Uint8Array {
  return wire(new Uint8Array(SIGNATURE_BYTES), message);
}

/** What we send: the verified signature and the stored message. */
export function signedTransaction(signature: Uint8Array, message: Uint8Array): Uint8Array {
  return wire(signature, message);
}
