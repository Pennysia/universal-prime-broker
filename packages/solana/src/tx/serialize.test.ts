import { address, getTransactionDecoder } from "@solana/kit";
import { MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { systemTransfer } from "./builders";
import { compileV0 } from "./compile";
import { reasonOf } from "./refuse";
import { signedTransaction, unsignedTransaction } from "./serialize";
import { verifySigned } from "./verify-signed";

const KEY = testKeypair();
const WALLET = address(KEY.wallet);
const MESSAGE = compileV0({
  payer: WALLET,
  instructions: [systemTransfer(WALLET, addr(5), 1_000n)],
  blockhash: addr(77),
  tables: [],
  keepStatic: [],
}).message;

describe("serialize", () => {
  it("fits the same one-packet limit as the wire contract and the compiler", () => {
    const largest = MAX_TRANSACTION_BYTES - 1 - 64;
    expect(unsignedTransaction(new Uint8Array(largest).fill(1))).toHaveLength(
      MAX_TRANSACTION_BYTES,
    );
    expect(() => unsignedTransaction(new Uint8Array(largest + 1).fill(1))).toThrow(
      expect.objectContaining({ detail: expect.objectContaining({ reason: "message_length" }) }),
    );
  });

  it("signed: bytes equal 0x01 || signature || message", () => {
    const signature = KEY.sign(MESSAGE);
    expect(Array.from(signedTransaction(signature, MESSAGE))).toEqual([
      1,
      ...signature,
      ...MESSAGE,
    ]);
  });

  it("unsigned: one empty signature slot before the message", () => {
    expect(Array.from(unsignedTransaction(MESSAGE))).toEqual([
      1,
      ...new Array(64).fill(0),
      ...MESSAGE,
    ]);
  });

  it("kit reads both back with our message bytes and the wallet's slot", () => {
    const signature = KEY.sign(MESSAGE);
    const tx = getTransactionDecoder().decode(signedTransaction(signature, MESSAGE));
    expect(Uint8Array.from(tx.messageBytes)).toEqual(MESSAGE);
    expect(Object.keys(tx.signatures)).toEqual([WALLET]);
    expect(Uint8Array.from(tx.signatures[WALLET] ?? [])).toEqual(signature);
    const unsigned = getTransactionDecoder().decode(unsignedTransaction(MESSAGE));
    expect(Object.keys(unsigned.signatures)).toEqual([WALLET]);
  });

  it("round-trips through verifySigned", async () => {
    const signature = KEY.sign(MESSAGE);
    const signed = signedTransaction(signature, MESSAGE);
    expect(await verifySigned(signed, MESSAGE, WALLET)).toEqual(signature);
  });

  it("refuses a signature that is not 64 bytes, or an empty or oversized message", () => {
    const r = (fn: () => unknown) => {
      try {
        fn();
        return null;
      } catch (error) {
        return reasonOf(error);
      }
    };
    expect(r(() => signedTransaction(new Uint8Array(63), MESSAGE))).toBe("signature_length");
    expect(r(() => unsignedTransaction(new Uint8Array()))).toBe("message_length");
    expect(r(() => unsignedTransaction(new Uint8Array(1232 - 64)))).toBe("message_length");
    expect(r(() => unsignedTransaction(new Uint8Array(1232 - 65)))).toBeNull();
  });
});
