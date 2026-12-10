import { getBase58Decoder } from "@solana/kit";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc, type RpcHandler } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { firstSignature, getSignatureStatuses, sendTransaction } from "./send";
import { testCaller } from "./test-helpers";

function setup(handlers: Record<string, RpcHandler>) {
  const rpc = fakeRpc(handlers);
  const clock = fixedClock();
  return {
    rpc,
    caller: testCaller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() }),
  };
}

const SIG = new Uint8Array(64).fill(5);
const WIRE = Uint8Array.from([1, ...SIG, 0x80, 1, 0, 0]);
const SIG58 = getBase58Decoder().decode(SIG);

describe("sendTransaction", () => {
  it("sends our base64 bytes with skipPreflight and no retries, and checks the signature", async () => {
    const { caller, rpc } = setup({ sendTransaction: () => SIG58 });
    expect(await sendTransaction(caller, WIRE)).toBe(SIG58);
    expect(rpc.calls[0]?.params).toEqual([
      Buffer.from(WIRE).toString("base64"),
      { encoding: "base64", skipPreflight: true, maxRetries: 0 },
    ]);
  });

  it("refuses a signature that is not ours, and a node error", async () => {
    const wrong = setup({ sendTransaction: () => "1111" });
    await expect(sendTransaction(wrong.caller, WIRE)).rejects.toMatchObject({
      detail: { reason: "bad_response", field: "signature" },
    });
    const refused = setup({
      sendTransaction: () => {
        throw { code: -32002, message: "preflight" };
      },
    });
    await expect(sendTransaction(refused.caller, WIRE)).rejects.toMatchObject({
      code: "upstream_unavailable",
      detail: { code: -32002 },
    });
    expect(() => firstSignature(Uint8Array.of(0))).toThrow(RangeError);
  });
});

describe("getSignatureStatuses", () => {
  it("splits into calls of 256 and reads each status", async () => {
    const { caller, rpc } = setup({
      getSignatureStatuses: ([list]) => ({
        context: { slot: 9 },
        value: (list as string[]).map((s, i) => {
          if (s === "s1") return null;
          if (s === "s2") {
            return {
              slot: 8,
              confirmations: null,
              err: { InstructionError: [4, { Custom: 6001 }] },
              status: { Err: {} },
              confirmationStatus: "finalized",
            };
          }
          return {
            slot: 7 + (i % 2),
            confirmations: 3,
            err: null,
            status: { Ok: null },
            confirmationStatus: "confirmed",
          };
        }),
      }),
    });
    const signatures = Array.from({ length: 300 }, (_, i) => `s${i}`);
    const statuses = await getSignatureStatuses(caller, signatures);
    expect(rpc.calls.map((c) => (c.params[0] as string[]).length)).toEqual([256, 44]);
    expect(rpc.calls[0]?.params[1]).toEqual({ searchTransactionHistory: false });
    expect(statuses).toHaveLength(300);
    expect(statuses[0]).toEqual({
      slot: 7n,
      confirmations: 3,
      failed: false,
      err: null,
      confirmationStatus: "confirmed",
    });
    expect(statuses[1]).toBeNull();
    expect(statuses[2]).toMatchObject({
      failed: true,
      err: { instructionIndex: 4, custom: 6001 },
      confirmations: null,
    });
  });
});
