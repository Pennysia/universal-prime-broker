import { MAX_PRIORITY_LAMPORTS, priorityLamports } from "@upb/core/fees";
import { microLamportsPerCu } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import {
  computeBudget,
  computeUnitLimit,
  computeUnitPrice,
  maxComputeUnitPrice,
  median,
} from "./compute";

describe("computeUnitLimit", () => {
  it.each([
    [null, 600_000],
    [0, 600_000],
    [-5, 600_000],
    [1.5, 600_000],
    [100_000, 130_000],
    [100_001, 130_002], // ⌈130,001.3⌉
    [1, 2],
    [1_076_923, 1_400_000], // ⌈1,399,999.9⌉
    [1_076_924, 1_400_000], // 1,400,001.2 → capped
    [5_000_000, 1_400_000],
  ])("hint %s → %i", (hint, limit) => {
    expect(computeUnitLimit(hint)).toBe(limit);
  });
});

describe("median (nearest rank)", () => {
  it.each([
    { name: "empty", samples: [], expected: null },
    { name: "one", samples: [7n], expected: 7n },
    { name: "two: the lower", samples: [3n, 1n], expected: 1n },
    { name: "three: the middle", samples: [5n, 1n, 9n], expected: 5n },
    { name: "four: the second", samples: [4n, 1n, 3n, 2n], expected: 2n },
  ])("$name", ({ samples, expected }) => {
    expect(median(samples)).toBe(expected);
  });
});

describe("computeUnitPrice", () => {
  it.each([
    ["empty sample → floor", [], 600_000, 1_000n],
    ["zeros → floor", [0n, 0n, 0n], 600_000, 1_000n],
    ["below floor → floor", [999n], 600_000, 1_000n],
    ["median above floor", [1_000n, 50_000n, 2_000_000n], 600_000, 50_000n],
    ["cap at 600,000 CU", [9_000_000n], 600_000, 1_666_666n],
    ["cap at 1,400,000 CU", [9_000_000n], 1_400_000, 714_285n],
    ["exactly the cap at 1,400,000 CU", [714_285n], 1_400_000, 714_285n],
    ["one above the cap at 1,400,000 CU", [714_286n], 1_400_000, 714_285n],
  ])("%s", (_name, samples, limit, price) => {
    expect(computeUnitPrice(samples, limit)).toBe(price);
  });

  it("refuses a negative sample", () => {
    expect(() => computeUnitPrice([-1n], 600_000)).toThrow(RangeError);
  });
});

describe("priority cap boundary", () => {
  it.each([600_000, 1_400_000, 130_000, 1])(
    "at limit %i the cap price fits and +1 does not",
    (limit) => {
      const cap = maxComputeUnitPrice(limit);
      expect(priorityLamports(limit, cap)).toBeLessThanOrEqual(MAX_PRIORITY_LAMPORTS);
      expect(priorityLamports(limit, microLamportsPerCu(cap + 1n))).toBeGreaterThan(
        MAX_PRIORITY_LAMPORTS,
      );
    },
  );

  it("refuses a non-positive limit", () => {
    expect(() => maxComputeUnitPrice(0)).toThrow(RangeError);
  });
});

describe("computeBudget", () => {
  it("combines limit, price and the exact priority fee", () => {
    expect(computeBudget(200_000, [10_000n, 20_000n, 30_000n])).toEqual({
      limit: 260_000,
      price: 20_000n,
      priority: 5_200n,
    });
  });

  it("never exceeds 0.001 SOL", () => {
    const budget = computeBudget(null, [10n ** 12n]);
    expect(budget).toEqual({ limit: 600_000, price: 1_666_666n, priority: 1_000_000n });
  });
});
