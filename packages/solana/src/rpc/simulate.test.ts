import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { addr, mintOf } from "../balance/test-helpers";
import { TOKEN_PROGRAM } from "../constants";
import { instructionErrorOf, simulateTransaction } from "./simulate";
import { testCaller } from "./test-helpers";

const WALLET = addr(1);
const ATA = addr(2);
const PROGRAM = addr(3);
const LOADED_W = addr(5);
const LOADED_R = addr(6);
const USDC = mintOf(10);

/** A v0 wire: one signature slot, 3 static keys, no instructions, table addr(4) (1 w + 1 r). */
function wire(): Uint8Array {
  const key = (n: number) => new Array(32).fill(n);
  const message = [
    0x80,
    1,
    0,
    1,
    3,
    ...key(1),
    ...key(2),
    ...key(3),
    ...key(9),
    0,
    1,
    ...key(4),
    1,
    0,
    1,
    1,
  ];
  return Uint8Array.from([1, ...new Array(64).fill(0), ...message]);
}

const b64 = (bytes: number[]) => [Buffer.from(bytes).toString("base64"), "base64"];

/** Shapes as the public RPC returned them on 2026-12-10 (spike F7), values constructed. */
const OK = {
  context: { slot: 400_000_000 },
  value: {
    err: null,
    logs: ["Program log: ok"],
    accounts: [
      {
        lamports: 2_039_280,
        owner: TOKEN_PROGRAM,
        data: b64([7, 7]),
        executable: false,
        rentEpoch: 0,
        space: 2,
      },
      null,
    ],
    unitsConsumed: 123_456,
    fee: 15_000,
    preBalances: [5_000_000_000, 2_039_280, 1, 0, 1],
    postBalances: [4_999_985_000, 2_039_280, 1, 0, 1],
    preTokenBalances: [
      {
        accountIndex: 1,
        mint: USDC,
        owner: WALLET,
        programId: TOKEN_PROGRAM,
        uiTokenAmount: { amount: "5", decimals: 6, uiAmount: 0, uiAmountString: "0.000005" },
      },
    ],
    postTokenBalances: [
      {
        accountIndex: 1,
        mint: USDC,
        owner: WALLET,
        programId: TOKEN_PROGRAM,
        uiTokenAmount: {
          amount: "18446744073709551615",
          decimals: 6,
          uiAmount: 1,
          uiAmountString: "1",
        },
      },
    ],
    innerInstructions: [
      {
        index: 0,
        instructions: [
          { programIdIndex: 0, accounts: [0, 3], data: "3Bxs4ThwQbE4vyj5", stackHeight: 2 },
        ],
      },
    ],
    loadedAddresses: { writable: [LOADED_W], readonly: [LOADED_R] },
    loadedAccountsDataSize: 1000,
    returnData: null,
  },
};

function setup(value: unknown) {
  const rpc = fakeRpc({ simulateTransaction: () => value });
  const clock = fixedClock();
  return {
    rpc,
    caller: testCaller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() }),
  };
}

describe("simulateTransaction", () => {
  it("sends our flags and normalises balances, post-state and inner instructions", async () => {
    const { caller, rpc } = setup(OK);
    const sim = await simulateTransaction(caller, wire(), [ATA, LOADED_W]);
    expect(rpc.calls[0]?.params[1]).toEqual({
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: false,
      commitment: "processed",
      innerInstructions: true,
      accounts: { addresses: [ATA, LOADED_W], encoding: "base64" },
    });
    expect(sim.err).toBeNull();
    expect(sim.unitsConsumed).toBe(123_456n);
    expect(sim.balances.accountKeys).toEqual([WALLET, ATA, PROGRAM, LOADED_W, LOADED_R]);
    expect(sim.balances.fee).toBe(15_000n);
    expect(sim.balances.postTokens[0]?.amount).toBe(2n ** 64n - 1n);
    expect(sim.accounts[0]).toMatchObject({
      address: ATA,
      lamports: 2_039_280n,
      data: Uint8Array.of(7, 7),
    });
    expect(sim.accounts[1]).toBeNull();
    expect(sim.inner[0]?.instructions[0]).toMatchObject({
      programId: WALLET,
      accounts: [WALLET, LOADED_W],
      stackHeight: 2,
    });
  });

  it("keeps a missing fee as null", async () => {
    const { caller } = setup({ ...OK, value: { ...OK.value, fee: undefined } });
    expect((await simulateTransaction(caller, wire(), [ATA, LOADED_W])).balances.fee).toBeNull();
  });

  it("is simulation_unavailable when a successful answer has no token balances", async () => {
    for (const field of ["preTokenBalances", "postTokenBalances"]) {
      for (const missing of [undefined, null]) {
        const { caller } = setup({ ...OK, value: { ...OK.value, [field]: missing } });
        await expect(simulateTransaction(caller, wire(), [ATA, LOADED_W])).rejects.toMatchObject({
          code: "simulation_unavailable",
          detail: { reason: "token_balances", method: "simulateTransaction" },
        });
      }
    }
  });

  it("returns a failed simulation with its error and null post-state", async () => {
    const failed = {
      ...OK,
      value: {
        ...OK.value,
        err: { InstructionError: [2, { Custom: 17 }] },
        accounts: [null, null],
        preTokenBalances: undefined,
        postTokenBalances: undefined,
      },
    };
    const { caller } = setup(failed);
    const sim = await simulateTransaction(caller, wire(), [ATA, LOADED_W]);
    expect(sim.err).toEqual({
      instructionIndex: 2,
      custom: 17,
      raw: '{"InstructionError":[2,{"Custom":17}]}',
    });
    expect(sim.accounts).toEqual([null, null]);
    // A failed simulation may omit its token balances: only its error and logs are used.
    expect(sim.balances.preTokens).toEqual([]);
  });

  it("is simulation_unavailable when the node fails or the table keys do not add up", async () => {
    const down = fakeRpc({
      simulateTransaction: () => {
        throw { code: -32005, message: "behind" };
      },
    });
    const clock = fixedClock();
    const caller = testCaller(down.fetch, { clock, timers: fakeTimers(clock), log: captureLog() });
    await expect(simulateTransaction(caller, wire(), [])).rejects.toMatchObject({
      code: "simulation_unavailable",
    });
    const { caller: c2 } = setup({
      ...OK,
      value: { ...OK.value, loadedAddresses: { writable: [], readonly: [] } },
    });
    await expect(simulateTransaction(c2, wire(), [])).rejects.toMatchObject({
      code: "simulation_unavailable",
      detail: { field: "loadedAddresses" },
    });
  });
});

describe("instructionErrorOf", () => {
  it("reads custom codes and keeps other errors as text", () => {
    expect(instructionErrorOf({ InstructionError: [0, "InvalidAccountData"] })).toMatchObject({
      instructionIndex: 0,
      custom: null,
    });
    expect(instructionErrorOf("BlockhashNotFound")).toEqual({ raw: '"BlockhashNotFound"' });
    expect(instructionErrorOf(null)).toBeNull();
  });
});
