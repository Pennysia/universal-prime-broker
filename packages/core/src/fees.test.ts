import { describe, expect, it } from "vitest";
import { priorityLamports, withinPriorityCap } from "./fees";
import { type Lamports, microLamportsPerCu } from "./model/amount";

const price = (n: bigint) => microLamportsPerCu(n);

describe("priorityLamports", () => {
  it.each([
    [1_000_000, 1_000_000n, 1_000_000n],
    [1_000_000, 1_000_001n, 1_000_001n],
    [1_400_000, 714_285n, 999_999n],
    [1_400_000, 714_286n, 1_000_001n],
    [600_000, 1_000n, 600n],
    [600_000, 1_001n, 601n],
    [200_000, 1n, 1n],
    [0, 5_000n, 0n],
    [200_000, 0n, 0n],
  ])("limit %s × %s µL/CU → %s lamports (rounded up)", (limit, p, lamports) => {
    expect(priorityLamports(limit, price(p))).toBe(lamports);
  });

  it("refuses limits outside 0..1,400,000 or not whole", () => {
    for (const limit of [-1, 1_400_001, 1.5, Number.NaN]) {
      expect(() => priorityLamports(limit, price(1n))).toThrow(RangeError);
    }
  });
});

describe("withinPriorityCap", () => {
  it("allows up to 1,000,000 lamports and no more", () => {
    expect(withinPriorityCap(priorityLamports(1_000_000, price(1_000_000n)))).toBe(true);
    expect(withinPriorityCap(priorityLamports(1_400_000, price(714_285n)))).toBe(true);
    expect(withinPriorityCap(priorityLamports(1_400_000, price(714_286n)))).toBe(false);
    expect(withinPriorityCap(priorityLamports(1_000_000, price(1_000_001n)))).toBe(false);
    expect(withinPriorityCap(-1n as Lamports)).toBe(false);
  });
});
