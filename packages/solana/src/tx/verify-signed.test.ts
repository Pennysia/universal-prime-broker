import { address } from "@solana/kit";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { systemTransfer } from "./builders";
import { compileV0 } from "./compile";
import { reasonOf } from "./refuse";
import { verifySigned } from "./verify-signed";

const KEY = testKeypair();
const OTHER = testKeypair(8);
const WALLET = address(KEY.wallet);

/** A message whose only signer and fee payer is the test wallet. */
const STORED = compileV0({
  payer: WALLET,
  instructions: [systemTransfer(WALLET, addr(5), 1_000n)],
  blockhash: addr(77),
  tables: [],
  keepStatic: [],
}).message;

const wire = (signature: Uint8Array, message = STORED, count = 1) =>
  Uint8Array.from([count, ...signature, ...message]);

async function code(signed: Uint8Array, stored = STORED, wallet = WALLET) {
  return verifySigned(signed, stored, wallet).then(
    () => null,
    (error: unknown) => ({ code: (error as { code?: string }).code, reason: reasonOf(error) }),
  );
}

describe("verifySigned", () => {
  it("accepts exactly [1, signature, stored] and returns the signature", async () => {
    const signature = KEY.sign(STORED);
    expect(await verifySigned(wire(signature), STORED, WALLET)).toEqual(signature);
  });

  it("refuses trailing bytes", async () => {
    const signed = Uint8Array.from([...wire(KEY.sign(STORED)), 0]);
    expect(await code(signed)).toEqual({ code: "message_mismatch", reason: "length" });
  });

  it("refuses a missing byte", async () => {
    const signed = wire(KEY.sign(STORED)).subarray(0, -1);
    expect(await code(signed)).toEqual({ code: "message_mismatch", reason: "length" });
  });

  it("refuses any one changed message byte, even when signed by the wallet", async () => {
    for (const at of [0, 1, 4, 40, STORED.length - 1]) {
      const changed = STORED.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(await code(wire(KEY.sign(changed), changed)), `byte ${at}`).toEqual({
        code: "message_mismatch",
        reason: "message",
      });
    }
  });

  it("refuses two signatures", async () => {
    const sig = KEY.sign(STORED);
    const two = Uint8Array.from([2, ...sig, ...OTHER.sign(STORED), ...STORED]);
    expect(await code(two)).toEqual({ code: "message_mismatch", reason: "signature_count" });
    // A count of 2 squeezed into the one-signature length is refused too.
    expect(await code(wire(sig, STORED, 2))).toEqual({
      code: "message_mismatch",
      reason: "signature_count",
    });
  });

  it("refuses a signature by another key", async () => {
    expect(await code(wire(OTHER.sign(STORED)))).toEqual({
      code: "signature_invalid",
      reason: "signature",
    });
  });

  it("refuses an empty or altered signature", async () => {
    expect(await code(wire(new Uint8Array(64)))).toMatchObject({ code: "signature_invalid" });
    const altered = KEY.sign(STORED);
    altered[10] = (altered[10] ?? 0) ^ 0xff;
    expect(await code(wire(altered))).toMatchObject({ code: "signature_invalid" });
  });

  it("refuses when the stored message is not the wallet's", async () => {
    const other = address(OTHER.wallet);
    expect(await code(wire(OTHER.sign(STORED)), STORED, other)).toEqual({
      code: "message_mismatch",
      reason: "signer",
    });
  });
});
