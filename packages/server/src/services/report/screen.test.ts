import { type Mint, raw, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { ReportSwap } from "./discover";
import { screenSwaps } from "./screen";
import {
  addressOf,
  mintAccount,
  mintOf,
  SOL,
  signatureOf,
  TOKEN_2022_PROGRAM,
  testRpc,
  USDC,
  WALLET,
} from "./testing";

const PLAIN = mintOf(31);
const FEE = mintOf(32);
const SCALED = mintOf(33);
const METADATA = mintOf(34);
const UNKNOWN_EXT = mintOf(35);
const NOT_A_MINT = mintOf(36);
const GONE = mintOf(37);

/** Token-2022 extension ids: 1 TransferFeeConfig, 25 ScaledUiAmount, 18/19 metadata. */
const ACCOUNTS: Record<string, unknown> = {
  [USDC]: mintAccount(6),
  [PLAIN]: mintAccount(9),
  [FEE]: mintAccount(6, TOKEN_2022_PROGRAM, [1]),
  [SCALED]: mintAccount(8, TOKEN_2022_PROGRAM, [18, 25]),
  [METADATA]: mintAccount(5, TOKEN_2022_PROGRAM, [18, 19]),
  [UNKNOWN_EXT]: mintAccount(5, TOKEN_2022_PROGRAM, [99]),
  [NOT_A_MINT]: { ...mintAccount(6), owner: addressOf(99) },
};

function swap(n: number, sell: Mint, buy: Mint): ReportSwap {
  return {
    swap: {
      signature: signatureOf(n),
      slot: 1n,
      blockTime: unixMs(1_000),
      wallet: WALLET as ReportSwap["swap"]["wallet"],
      sell: { mint: sell, raw: raw(100n), decimals: null },
      buy: { mint: buy, raw: raw(200n), decimals: null },
      fees: [],
      sponsored: false,
    },
    blockTime: unixMs(1_000),
    venue: { programs: [], label: "unknown" },
    candidates: [],
  };
}

function setup() {
  const rpc = fakeRpc({
    getMultipleAccounts: ([keys]) => ({
      context: { slot: 1 },
      value: (keys as string[]).map((k) => ACCOUNTS[k] ?? null),
    }),
  });
  const clock = fixedClock();
  return {
    rpc,
    client: testRpc(rpc.fetch, { clock, log: captureLog(), timers: fakeTimers(clock) }),
  };
}

describe("screenSwaps", () => {
  it("reads every distinct mint in one call, SOL from constants", async () => {
    const { rpc, client } = setup();
    const swaps = [swap(1, SOL, USDC), swap(2, USDC, PLAIN), swap(3, PLAIN, SOL)];
    const got = await screenSwaps(client, swaps);
    const reads = rpc.calls.filter((c) => c.method === "getMultipleAccounts");
    expect(reads).toHaveLength(1);
    expect([...((reads[0]?.params[0] ?? []) as string[])].sort()).toEqual([PLAIN, USDC].sort());
    expect(got.unreadable).toBe(0);
    expect(got.swaps.map((s) => s.refused)).toEqual([null, null, null]);
    expect(got.swaps[0]?.sell).toEqual({
      mint: SOL,
      raw: 100n,
      decimals: 9,
      program: "spl-token",
      symbol: "SOL",
    });
    expect(got.swaps[0]?.buy).toMatchObject({ decimals: 6, program: "spl-token", symbol: "USDC" });
    expect(got.swaps[1]?.buy).toMatchObject({ decimals: 9, symbol: null });
  });

  it.each([
    [FEE, "TransferFeeConfig", 6],
    [SCALED, "ScaledUiAmount", 8],
    [UNKNOWN_EXT, "Extension99", 5],
  ])("refuses %s (%s) but keeps its legs", async (bad, name, decimals) => {
    const { client } = setup();
    const got = await screenSwaps(client, [swap(1, SOL, bad), swap(2, bad, USDC)]);
    for (const s of got.swaps) {
      expect(s.refused).toMatchObject({ mint: bad, name });
    }
    expect(got.swaps[0]?.buy).toMatchObject({ mint: bad, decimals, program: "token-2022" });
  });

  it("accepts a Token-2022 mint whose extensions are harmless", async () => {
    const { client } = setup();
    const got = await screenSwaps(client, [swap(1, SOL, METADATA)]);
    expect(got.swaps[0]?.refused).toBeNull();
    expect(got.swaps[0]?.buy).toMatchObject({ decimals: 5, program: "token-2022" });
  });

  it("counts a swap whose mint cannot be read, instead of guessing", async () => {
    const { client } = setup();
    const got = await screenSwaps(client, [
      swap(1, SOL, NOT_A_MINT),
      swap(2, GONE, USDC),
      swap(3, SOL, USDC),
    ]);
    expect(got.unreadable).toBe(2);
    expect(got.swaps.map((s) => s.found.swap.signature)).toEqual([signatureOf(3)]);
  });

  it("makes no call when every leg is SOL or there are no swaps", async () => {
    const { rpc, client } = setup();
    expect(await screenSwaps(client, [])).toEqual({ swaps: [], unreadable: 0 });
    expect(rpc.calls).toHaveLength(0);
  });
});
