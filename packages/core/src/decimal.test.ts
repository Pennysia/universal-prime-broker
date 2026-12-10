import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MIN_PRICE_E18,
  parseDecimal,
  plainDecimalFromNumber,
  priceE18FromDecimal,
  priceE18FromNumber,
  toDecimalString,
} from "./decimal";

describe("parseDecimal", () => {
  it("scales exact decimal text", () => {
    expect(parseDecimal("0", 6)).toEqual({ ok: true, value: 0n });
    expect(parseDecimal("12.5", 6)).toEqual({ ok: true, value: 12_500_000n });
    expect(parseDecimal("0.000012", 6)).toEqual({ ok: true, value: 12n });
    expect(parseDecimal("1.50", 2)).toEqual({ ok: true, value: 150n });
    expect(parseDecimal("7", 0)).toEqual({ ok: true, value: 7n });
    expect(parseDecimal("18446744073709551616", 0)).toEqual({
      ok: true,
      value: 18_446_744_073_709_551_616n,
    });
  });

  it.each([
    [""],
    ["-1"],
    ["+1"],
    ["1e3"],
    ["1E-3"],
    ["NaN"],
    ["Infinity"],
    [" 1"],
    ["1 "],
    ["1,000"],
    [".5"],
    ["1."],
    ["."],
    ["01"],
    ["00.5"],
    ["0x10"],
    ["1.2.3"],
    ["١"],
    ["9".repeat(101)],
  ])("refuses %j as invalid", (text) => {
    expect(parseDecimal(text, 6)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses non-zero digits beyond the scale unless asked to truncate", () => {
    expect(parseDecimal("0.0000001", 6)).toEqual({ ok: false, reason: "precision" });
    expect(parseDecimal("1.1234567", 6, "truncate")).toEqual({ ok: true, value: 1_123_456n });
    expect(parseDecimal("1.1000000", 6)).toEqual({ ok: true, value: 1_100_000n });
  });

  it("refuses a scale outside 0..36", () => {
    expect(() => parseDecimal("1", -1)).toThrow(RangeError);
    expect(() => parseDecimal("1", 37)).toThrow(RangeError);
    expect(() => parseDecimal("1", 1.5)).toThrow(RangeError);
  });

  it("round-trips decimal text -> bigint -> text", () => {
    const decimalText = fc
      .tuple(fc.bigInt({ min: 0n, max: 10n ** 30n }), fc.integer({ min: 0, max: 24 }))
      .map(([value, scale]) => ({ value, scale, text: toDecimalString(value, scale) }));
    fc.assert(
      fc.property(decimalText, ({ value, scale, text }) => {
        expect(text).toMatch(/^(0|[1-9]\d*)(\.\d*[1-9])?$/);
        expect(parseDecimal(text, scale)).toEqual({ ok: true, value });
        const again = parseDecimal(text, scale);
        expect(again.ok && toDecimalString(again.value, scale)).toBe(text);
      }),
    );
  });
});

describe("toDecimalString", () => {
  it("writes canonical text, signed values included", () => {
    expect(toDecimalString(0n, 18)).toBe("0");
    expect(toDecimalString(1n, 18)).toBe("0.000000000000000001");
    expect(toDecimalString(1_500_000n, 6)).toBe("1.5");
    expect(toDecimalString(-25n, 2)).toBe("-0.25");
    expect(toDecimalString(42n, 0)).toBe("42");
  });
});

describe("priceE18FromDecimal", () => {
  it("parses prices exactly, dropping digits beyond 18 decimals", () => {
    expect(priceE18FromDecimal("0.000012")).toEqual({ ok: true, value: 12_000_000_000_000n });
    expect(priceE18FromDecimal("150.25")).toEqual({
      ok: true,
      value: 150_250_000_000_000_000_000n,
    });
    expect(priceE18FromDecimal("1.0000000000000000019")).toEqual({
      ok: true,
      value: 1_000_000_000_000_000_001n,
    });
  });

  it("accepts 1e-12 and refuses anything smaller with precision", () => {
    expect(priceE18FromDecimal("0.000000000001")).toEqual({ ok: true, value: MIN_PRICE_E18 });
    expect(priceE18FromDecimal("0.000000000000999999")).toEqual({
      ok: false,
      reason: "precision",
    });
    expect(priceE18FromDecimal("0.0000000000000000001")).toEqual({
      ok: false,
      reason: "precision",
    });
  });

  it("refuses zero and malformed text as invalid", () => {
    for (const text of ["0", "0.000", "", "-1", "1e-3", "NaN"]) {
      expect(priceE18FromDecimal(text)).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("priceE18FromNumber", () => {
  it("converts JSON floats through their shortest round-trip text", () => {
    expect(priceE18FromNumber(1.2e-7)).toEqual({ ok: true, value: 120_000_000_000n });
    expect(priceE18FromNumber(0.1)).toEqual({ ok: true, value: 100_000_000_000_000_000n });
    expect(priceE18FromNumber(123456.789)).toEqual({
      ok: true,
      value: 123_456_789_000_000_000_000_000n,
    });
    expect(priceE18FromNumber(1e-12)).toEqual({ ok: true, value: MIN_PRICE_E18 });
    expect(priceE18FromNumber(1e21)).toEqual({ ok: true, value: 10n ** 39n });
  });

  it("refuses prices below 1e-12 with precision", () => {
    expect(priceE18FromNumber(1e-13)).toEqual({ ok: false, reason: "precision" });
    expect(priceE18FromNumber(9.99e-13)).toEqual({ ok: false, reason: "precision" });
    expect(priceE18FromNumber(5e-324)).toEqual({ ok: false, reason: "precision" });
  });

  it.each([
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY],
    [-1],
    [-1e-7],
    [0],
    [-0],
  ])("refuses %s as invalid", (n) => {
    expect(priceE18FromNumber(n)).toEqual({ ok: false, reason: "invalid" });
  });

  it("writes plain decimals for exponent forms", () => {
    expect(plainDecimalFromNumber(1.5e-10)).toBe("0.00000000015");
    expect(plainDecimalFromNumber(2.5e22)).toBe("25000000000000000000000");
    expect(plainDecimalFromNumber(1.25)).toBe("1.25");
    expect(plainDecimalFromNumber(0)).toBe("0");
  });

  it("keeps the float's own decimal for every price from 1e-12 to 1e12", () => {
    const price = fc.double({ min: 1e-12, max: 1e12, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(price, (n) => {
        const text = plainDecimalFromNumber(n);
        expect(text).not.toBeNull();
        expect(text).not.toMatch(/e/i);
        expect(Number.parseFloat(text ?? "")).toBe(n);
        const result = priceE18FromNumber(n);
        expect(result.ok).toBe(true);
        if (result.ok) {
          // Exact up to 18 decimals: the only loss is digits beyond 1e-18 (< 1 ppm here).
          const back = Number.parseFloat(toDecimalString(result.value, 18));
          expect(Math.abs(back - n) / n).toBeLessThan(1e-6);
        }
      }),
    );
  });
});
