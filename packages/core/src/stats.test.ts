import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CentiBps } from "./model/amount";
import { median, percentile, weightedMean } from "./stats";

const c = (...values: bigint[]) => values as CentiBps[];

describe("median", () => {
  it.each([
    [c(), null],
    [c(7n), 7n],
    [c(3n, 1n, 2n), 2n],
    [c(4n, 1n, 2n, 3n), 3n], // (2 + 3) / 2 = 2.5 → 3
    [c(-4n, -1n), -2n], // −2.5 → −2 (up)
    [c(10n, 10n, -5n, 100n), 10n],
  ])("%s → %s", (values, expected) => {
    expect(median(values)).toBe(expected);
  });

  it("does not reorder its input", () => {
    const input = c(3n, 1n, 2n);
    median(input);
    expect(input).toEqual([3n, 1n, 2n]);
  });

  it("lies between the minimum and the maximum", () => {
    const values = fc.array(fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }), { minLength: 1 });
    fc.assert(
      fc.property(values, (vs) => {
        const m = median(vs as CentiBps[]) ?? 0n;
        expect(vs.some((v) => v <= m) && vs.some((v) => v >= m)).toBe(true);
      }),
    );
  });
});

describe("percentile", () => {
  const ten = c(10n, 9n, 8n, 7n, 6n, 5n, 4n, 3n, 2n, 1n);

  it.each([
    [0, 1n],
    [10, 1n],
    [11, 2n],
    [50, 5n],
    [90, 9n],
    [95, 10n],
    [100, 10n],
  ])("p%s of 1..10 → %s", (p, expected) => {
    expect(percentile(ten, p)).toBe(expected);
  });

  it("is null for an empty set and refuses p outside 0..100", () => {
    expect(percentile(c(), 50)).toBeNull();
    for (const p of [-1, 101, 2.5]) expect(() => percentile(ten, p)).toThrow(RangeError);
  });
});

describe("weightedMean", () => {
  it("weights each value by its notional, rounded up", () => {
    expect(
      weightedMean([
        { value: 100n as CentiBps, weight: 3n },
        { value: -100n as CentiBps, weight: 1n },
      ]),
    ).toBe(50n);
    expect(
      weightedMean([
        { value: 1n as CentiBps, weight: 1n },
        { value: 2n as CentiBps, weight: 2n },
      ]),
    ).toBe(2n); // 5 / 3 → 2
    expect(weightedMean([{ value: 7n as CentiBps, weight: 10n ** 30n }])).toBe(7n);
  });

  it("is null for no items or no weight, and refuses negative weights", () => {
    expect(weightedMean([])).toBeNull();
    expect(weightedMean([{ value: 5n as CentiBps, weight: 0n }])).toBeNull();
    expect(() => weightedMean([{ value: 5n as CentiBps, weight: -1n }])).toThrow(RangeError);
  });

  it("equals the plain mean (rounded up) when the weights are equal", () => {
    const values = fc.array(fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }), { minLength: 1 });
    fc.assert(
      fc.property(values, fc.bigInt({ min: 1n, max: 10n ** 20n }), (vs, w) => {
        const mean = weightedMean(vs.map((v) => ({ value: v as CentiBps, weight: w })));
        const sum = vs.reduce((a, b) => a + b, 0n);
        const n = BigInt(vs.length);
        const expected = sum / n + (sum % n > 0n ? 1n : 0n);
        expect(mean).toBe(expected);
      }),
    );
  });
});
