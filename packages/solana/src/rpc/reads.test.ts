import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc, type RpcHandler } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { TOKEN_PROGRAM } from "../constants";
import { createReads } from "./reads";
import { testCaller } from "./test-helpers";

function setup(handlers: Record<string, RpcHandler>) {
  const rpc = fakeRpc(handlers);
  const clock = fixedClock();
  const caller = testCaller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() });
  return { rpc, reads: createReads(caller) };
}

describe("createReads", () => {
  it("reads the latest blockhash, height and slot at confirmed", async () => {
    const { reads, rpc } = setup({
      getLatestBlockhash: () => ({
        context: { slot: 400_000_001 },
        value: {
          blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N",
          lastValidBlockHeight: 380_000_150,
        },
      }),
      getBlockHeight: () => 380_000_000,
      getSlot: () => 400_000_002,
    });
    expect(await reads.getLatestBlockhash()).toEqual({
      blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N",
      lastValidBlockHeight: 380_000_150n,
      contextSlot: 400_000_001n,
    });
    expect(await reads.getBlockHeight()).toBe(380_000_000n);
    expect(await reads.getSlot()).toBe(400_000_002n);
    expect(rpc.calls.map((c) => c.params)).toEqual([
      [{ commitment: "confirmed" }],
      [{ commitment: "confirmed" }],
      [{ commitment: "confirmed" }],
    ]);
  });

  it("reads accounts as base64 in calls of at most 100, keeping order and nulls", async () => {
    const keys = Array.from({ length: 150 }, (_, i) => addr(i + 1));
    const { reads, rpc } = setup({
      getMultipleAccounts: ([list]) => ({
        context: { slot: 1 },
        value: (list as string[]).map((_k, i) =>
          i % 2 === 1
            ? null
            : {
                lamports: 2_039_280,
                owner: TOKEN_PROGRAM,
                data: [Buffer.from([i, 1, 2]).toString("base64"), "base64"],
                executable: false,
                rentEpoch: 18446744073709551615n.toString(),
                space: 3,
              },
        ),
      }),
    });
    const accounts = await reads.getMultipleAccounts(keys);
    expect(accounts).toHaveLength(150);
    expect(rpc.calls.map((c) => (c.params[0] as string[]).length)).toEqual([100, 50]);
    expect(rpc.calls[0]?.params[1]).toEqual({ encoding: "base64", commitment: "confirmed" });
    expect(accounts[1]).toBeNull();
    expect(accounts[100]).toEqual({
      address: keys[100],
      lamports: 2_039_280n,
      owner: TOKEN_PROGRAM,
      data: Uint8Array.from([0, 1, 2]),
      executable: false,
      space: 3n,
    });
  });

  it("caches rent per size and does not cache a failure", async () => {
    let fail = true;
    const { reads, rpc } = setup({
      getMinimumBalanceForRentExemption: ([size]) => {
        if (fail) {
          fail = false;
          throw { code: -32005, message: "behind" };
        }
        return (Number(size) + 128) * 6960;
      },
    });
    await expect(reads.getMinimumBalanceForRentExemption(165)).rejects.toMatchObject({
      code: "upstream_unavailable",
    });
    expect(await reads.getMinimumBalanceForRentExemption(165)).toBe(2_039_280n);
    expect(await reads.getMinimumBalanceForRentExemption(165)).toBe(2_039_280n);
    expect(await reads.getMinimumBalanceForRentExemption(170)).toBe(2_074_080n);
    expect(rpc.calls).toHaveLength(3);
  });
});
