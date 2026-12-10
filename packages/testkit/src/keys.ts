import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { type Wallet, wallet } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";

export interface TestKeypair {
  wallet: Wallet;
  publicKey: Uint8Array;
  sign(message: Uint8Array): Uint8Array;
  verify(message: Uint8Array, signature: Uint8Array): boolean;
}

const PKCS8_ED25519 = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/**
 * A deterministic ed25519 keypair for submit tests. Never funded, never used on a real
 * network: the seed is a test constant.
 */
export function testKeypair(seedByte = 7): TestKeypair {
  const seed = new Uint8Array(32).fill(seedByte);
  const der = new Uint8Array(PKCS8_ED25519.length + 32);
  der.set(PKCS8_ED25519);
  der.set(seed, PKCS8_ED25519.length);
  const privateKey = createPrivateKey({ key: Buffer.from(der), format: "der", type: "pkcs8" });
  const publicKeyObject = createPublicKey(privateKey);
  const spki = publicKeyObject.export({ format: "der", type: "spki" });
  const publicKey = new Uint8Array(spki.subarray(spki.length - 32));
  return {
    wallet: wallet(base58Encode(publicKey)),
    publicKey,
    sign: (message) => new Uint8Array(sign(null, message, privateKey)),
    verify: (message, signature) => verify(null, message, publicKeyObject, signature),
  };
}
