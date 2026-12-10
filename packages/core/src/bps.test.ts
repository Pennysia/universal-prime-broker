import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ceilDiv, diffCentiBps, divide, floorAfterSlippage, floorDiv, mulDiv } from "./bps";
import { MAX_SLIPPAGE_BPS, type Raw, raw, U64_MAX } from "./model/amount";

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

const rawAmount = fc.bigInt({ min: 0n, max: U64_MAX }).map((n) => n as Raw);

describe("floorAfterSlippage", () => {
  it("rounds the floor down", () => {
    expect(floorAfterSlippage(raw("1000000"), 50)).toBe(995_000n);
    expect(floorAfterSlippage(raw("999"), 1)).toBe(998n);
    expect(floorAfterSlippage(raw("1"), 1)).toBe(0n);
    expect(floorAfterSlippage(raw("12345"), 0)).toBe(12_345n);
    expect(floorAfterSlippage(raw(U64_MAX), 1000)).toBe((U64_MAX * 9n) / 10n);
  });

  it("refuses slippage outside 0..MAX_SLIPPAGE_BPS or not whole", () => {
    for (const bps of [-1, MAX_SLIPPAGE_BPS + 1, 0.5, Number.NaN]) {
      expect(() => floorAfterSlippage(raw("100"), bps)).toThrow(RangeError);
    }
  });

  it("never exceeds out and never undercuts the slippage", () => {
    const bps = fc.integer({ min: 0, max: MAX_SLIPPAGE_BPS });
    fc.assert(
      fc.property(rawAmount, bps, (out, b) => {
        const floor = floorAfterSlippage(out, b);
        expect(floor <= out).toBe(true);
        expect(floor >= 0n).toBe(true);
        // floor is the largest integer with floor × 10,000 ≤ out × (10,000 − bps)
        const allowed = out * (10_000n - BigInt(b));
        expect(floor * 10_000n <= allowed && (floor + 1n) * 10_000n > allowed).toBe(true);
      }),
    );
  });
});

describe("diffCentiBps", () => {
  it.each([
    // [actual, reference, centi-bps]: positive = worse for the user
    [990n, 1000n, 10_000n],
    [1010n, 1000n, -10_000n],
    [1000n, 1000n, 0n],
    [0n, 1000n, 1_000_000n],
    [2000n, 1000n, -1_000_000n],
    // a loss of a third of a centi-bp rounds up to a whole one
    [2_999_999n, 3_000_000n, 1n],
    // a gain of a third of a centi-bp rounds toward zero: never overstated
    [3_000_001n, 3_000_000n, 0n],
    [3_000_004n, 3_000_000n, -1n],
  ])("actual %s vs reference %s → %s", (actual, reference, expected) => {
    expect(diffCentiBps(actual, reference)).toBe(expected);
  });

  it("is null without a positive reference", () => {
    expect(diffCentiBps(5n, 0n)).toBeNull();
    expect(diffCentiBps(5n, -1n)).toBeNull();
  });

  it("rounds toward worse: never below the exact difference, within one centi-bp", () => {
    const positive = fc.bigInt({ min: 1n, max: U64_MAX });
    fc.assert(
      fc.property(rawAmount, positive, (actual, reference) => {
        const d = diffCentiBps(actual, reference) ?? 0n;
        const exact = (reference - actual) * 1_000_000n; // = d_exact × reference
        expect(d * reference >= exact).toBe(true);
        expect((d - 1n) * reference < exact).toBe(true);
        expect(d > 0n).toBe(actual < reference);
      }),
    );
  });
});
