import { microLamportsPerCu } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { type FeeSample, getRecentPrioritizationFees, p50 } from "./fees";
import { testCaller } from "./test-helpers";

const sample = (fee: bigint, slot = 1n): FeeSample => ({
  slot,
  microLamportsPerCu: microLamportsPerCu(fee),
});

describe("p50", () => {
  it.each([
    [[5n], 5n],
    [[3n, 1n], 1n],
    [[0n, 0n, 7_000n], 0n],
    [[9n, 1n, 5n, 3n], 3n],
    [[10_000n, 1_000n, 50_000n, 2_000n, 0n], 2_000n],
  ])("case %#", (fees, expected) => {
    expect(p50(fees.map((f) => sample(f)))).toBe(expected);
  });

  it("is null without samples", () => {
    expect(p50([])).toBeNull();
  });
});

describe("getRecentPrioritizationFees", () => {
  it("asks for the given accounts and reads exact fees", async () => {
    const rpc = fakeRpc({
      getRecentPrioritizationFees: () => [
        { slot: 400_000_001, prioritizationFee: 0 },
        { slot: 400_000_002, prioritizationFee: 25_000 },
      ],
    });
    const clock = fixedClock();
    const caller = testCaller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() });
    const fees = await getRecentPrioritizationFees(caller, [addr(1), addr(2)]);
    expect(rpc.calls[0]?.params).toEqual([[addr(1), addr(2)]]);
    expect(fees).toEqual([sample(0n, 400_000_001n), sample(25_000n, 400_000_002n)]);
    await expect(
      getRecentPrioritizationFees(
        caller,
        Array.from({ length: 129 }, (_, i) => addr(i + 1)),
      ),
    ).rejects.toThrow(RangeError);
  });
});
