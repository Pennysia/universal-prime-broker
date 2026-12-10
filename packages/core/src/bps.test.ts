import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ceilDiv, divide, floorDiv, mulDiv } from "./bps";

const big = fc.bigInt({ min: -(10n ** 40n), max: 10n ** 40n });
const nonZero = big.filter((d) => d !== 0n);

describe("floorDiv and ceilDiv", () => {
  it.each([
    [7n, 2n, 3n, 4n],
    [-7n, 2n, -4n, -3n],
    [7n, -2n, -4n, -3n],
    [-7n, -2n, 3n, 4n],
    [6n, 2n, 3n, 3n],
    [-6n, 2n, -3n, -3n],
    [0n, 5n, 0n, 0n],
    [1n, 1_000_000n, 0n, 1n],
    [-1n, 1_000_000n, -1n, 0n],
  ])("%s / %s → floor %s, ceil %s", (n, d, floor, ceil) => {
    expect(floorDiv(n, d)).toBe(floor);
    expect(ceilDiv(n, d)).toBe(ceil);
    expect(divide(n, d, "floor")).toBe(floor);
    expect(divide(n, d, "ceil")).toBe(ceil);
  });

  it("refuses division by zero", () => {
    expect(() => floorDiv(1n, 0n)).toThrow(RangeError);
    expect(() => ceilDiv(1n, 0n)).toThrow(RangeError);
    expect(() => mulDiv(1n, 2n, 0n, "floor")).toThrow(RangeError);
  });

  it("brackets the rational quotient", () => {
    fc.assert(
      fc.property(big, nonZero, (n, d) => {
        const f = floorDiv(n, d);
        const c = ceilDiv(n, d);
        // Compare as fractions with a positive denominator: f ≤ n/d ≤ c and c − f ≤ 1.
        const [num, den] = d < 0n ? [-n, -d] : [n, d];
        expect(f * den <= num).toBe(true);
        expect((f + 1n) * den > num).toBe(true);
        expect(c * den >= num).toBe(true);
        expect((c - 1n) * den < num).toBe(true);
        expect(c - f).toBe(num % den === 0n ? 0n : 1n);
      }),
    );
  });
});

describe("mulDiv", () => {
  it("rounds once, after the exact product", () => {
    expect(mulDiv(10n, 3n, 4n, "floor")).toBe(7n);
    expect(mulDiv(10n, 3n, 4n, "ceil")).toBe(8n);
    expect(mulDiv(-10n, 3n, 4n, "floor")).toBe(-8n);
    expect(mulDiv(-10n, 3n, 4n, "ceil")).toBe(-7n);
    const u64 = 2n ** 64n - 1n;
    expect(mulDiv(u64, u64, u64, "floor")).toBe(u64);
  });

  it("matches the rational a·b/c within one unit, in the named direction", () => {
    fc.assert(
      fc.property(big, big, nonZero, (a, b, c) => {
        const floor = mulDiv(a, b, c, "floor");
        const ceil = mulDiv(a, b, c, "ceil");
        const [num, den] = c < 0n ? [-(a * b), -c] : [a * b, c];
        expect(floor * den <= num && num < (floor + 1n) * den).toBe(true);
        expect(ceil * den >= num && num > (ceil - 1n) * den).toBe(true);
      }),
    );
  });
});
