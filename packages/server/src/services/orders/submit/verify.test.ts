import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { builtOrder, signWire } from "../testing-order";
import { verifyAndClaim } from "./verify";

const KEYS = testKeypair();
const OTHER = testKeypair(8);

async function setup() {
  const clock = fixedClock();
  const built = await builtOrder(KEYS, clock);
  const deps = { store: built.store, clock };
  return { clock, built, deps };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (thrown) {
    if (thrown instanceof ApiError) return thrown.code;
    throw thrown;
  }
  return "accepted";
}

/** Flips `mask` in byte `at` (counted from the end when negative). */
function flip(bytes: Uint8Array, at: number, mask = 1): Uint8Array {
  const copy = Uint8Array.from(bytes);
  const i = at < 0 ? copy.length + at : at;
  copy[i] = (copy[i] ?? 0) ^ mask;
  return copy;
}

function edit(bytes: Uint8Array, change: (b: Uint8Array) => void): Uint8Array {
  const copy = Uint8Array.from(bytes);
  change(copy);
  return copy;
}

describe("verifyAndClaim", () => {
  it("claims the exact signed bytes and writes the signature before any send", async () => {
    const { built, deps } = await setup();
    const result = await verifyAndClaim(deps, built.order.id, built.signed);
    expect(result.kind).toBe("claimed");
    if (result.kind !== "claimed") return;
    expect(result.wire).toEqual(built.signed);
    // Our own serialization: a new buffer, never the client's.
    expect(result.wire).not.toBe(built.signed);
    const stored = built.store.get(built.order.id);
    expect(stored?.state).toBe("submitting");
    expect(stored?.signature).toBe(base58Encode(built.signature));
    expect(stored?.signedWire).toEqual(built.signed);
    expect(built.chain.calls).toEqual([]);
  });

  /** Each attack is refused with its code, and the order stays built and unsigned. */
  const attacks: [string, (b: Uint8Array, m: Uint8Array) => Uint8Array, string][] = [
    ["a trailing byte after the message", (b) => Uint8Array.of(...b, 0), "message_mismatch"],
    ["one changed message byte", (b) => flip(b, -1), "message_mismatch"],
    ["a changed account key byte", (b) => flip(b, 200, 0x80), "message_mismatch"],
    [
      "a second signature slot",
      (b) => Uint8Array.of(2, ...b.subarray(1, 65), ...new Uint8Array(64), ...b.subarray(65)),
      "message_mismatch",
    ],
    ["a truncated transaction", (b) => b.subarray(0, b.length - 1), "message_mismatch"],
    ["no signature at all", (_b, m) => Uint8Array.of(0, ...m), "message_mismatch"],
    ["an all-zero signature", (b) => edit(b, (c) => c.fill(0, 1, 65)), "signature_invalid"],
    ["one flipped signature bit", (b) => flip(b, 10), "signature_invalid"],
    ["another wallet's signature", (_b, m) => signWire(OTHER, m), "signature_invalid"],
    [
      "the wallet's signature over other bytes",
      (b, m) => {
        const other = flip(m, -1);
        return Uint8Array.of(1, ...KEYS.sign(other), ...b.subarray(65));
      },
      "signature_invalid",
    ],
  ];

  it.each(attacks)("refuses %s", async (_name, attack, code) => {
    const { built, deps } = await setup();
    const signed = attack(built.signed, built.order.message);
    expect(await codeOf(verifyAndClaim(deps, built.order.id, signed))).toBe(code);
    expect(built.store.get(built.order.id)).toMatchObject({ state: "built", signature: null });
  });

  it("refuses an expired ticket and leaves the order built", async () => {
    const { built, deps, clock } = await setup();
    clock.advance(TICKET_TTL_MS);
    expect(await codeOf(verifyAndClaim(deps, built.order.id, built.signed))).toBe("order_expired");
    expect(built.store.get(built.order.id)?.state).toBe("built");
  });

  it("refuses an unknown order", async () => {
    const { built, deps } = await setup();
    expect(await codeOf(verifyAndClaim(deps, "o_unknownorder000000000", built.signed))).toBe(
      "not_found",
    );
  });

  it("treats the same bytes again as a repeat, and other bytes as order_state", async () => {
    const { built, deps } = await setup();
    await verifyAndClaim(deps, built.order.id, built.signed);
    const again = await verifyAndClaim(deps, built.order.id, Uint8Array.from(built.signed));
    expect(again).toMatchObject({ kind: "repeat", order: { state: "submitting" } });
    const other = flip(built.signed, 10);
    expect(await codeOf(verifyAndClaim(deps, built.order.id, other))).toBe("order_state");
  });

  it("lets only one of two concurrent submits claim", async () => {
    const { built, deps } = await setup();
    const [a, b] = await Promise.all([
      verifyAndClaim(deps, built.order.id, built.signed),
      verifyAndClaim(deps, built.order.id, Uint8Array.from(built.signed)),
    ]);
    expect([a.kind, b.kind].sort()).toEqual(["claimed", "repeat"]);
  });
});
