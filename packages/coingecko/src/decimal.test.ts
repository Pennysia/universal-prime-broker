import { priceE18 } from "@upb/core/model/amount";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decimalToE18, parsePrice, ratioE18 } from "./decimal";

describe("decimalToE18", () => {
  it.each([
    ["1", 10n ** 18n],
    ["0.5", 5n * 10n ** 17n],
    ["123.456", 123_456n * 10n ** 15n],
    ["1.5e-7", 150_000_000_000n],
    ["1e+21", 10n ** 39n],
    ["2E3", 2_000n * 10n ** 18n],
    ["0.1234567890123456789999", 123_456_789_012_345_678n],
    ["0.000000000000000000001", 0n],
  ])("%s", (text, expected) => {
    expect(decimalToE18(text)).toBe(expected);
  });

  it.each(["", "-1", "abc", "1.", ".5", "1e999", "NaN", "0x10"])("refuses %j", (text) => {
    expect(decimalToE18(text)).toBeNull();
  });
});

describe("parsePrice", () => {
  it("parses JSON numbers through their shortest text, exactly", () => {
    expect(parsePrice(0.1)).toEqual({ ok: true, value: 10n ** 17n });
    expect(parsePrice(1.2e-7)).toEqual({ ok: true, value: 120_000_000_000n });
    expect(parsePrice("0.000012345678901234567890123456789012345678")).toEqual({
      ok: true,
      value: 12_345_678_901_234n,
    });
  });

  it("refuses zero, negatives, non-numbers and prices below 1e-12", () => {
    expect(parsePrice(0)).toEqual({ ok: false, reason: "invalid" });
    expect(parsePrice("0.000")).toEqual({ ok: false, reason: "invalid" });
    expect(parsePrice(-1)).toEqual({ ok: false, reason: "invalid" });
    expect(parsePrice(null)).toEqual({ ok: false, reason: "invalid" });
    expect(parsePrice(Number.NaN)).toEqual({ ok: false, reason: "invalid" });
    expect(parsePrice(1e-13)).toEqual({ ok: false, reason: "precision" });
    expect(parsePrice(1e-12)).toEqual({ ok: true, value: 1_000_000n });
  });

  it("never loses digits a float would keep (property, 1e-12 to 1e12)", () => {
    fc.assert(
      fc.property(fc.double({ min: 1e-12, max: 1e12, noNaN: true }), (n) => {
        const parsed = parsePrice(n);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        // Floored at 1e-18; the rest is the float error of reading the result back.
        const back = Number(parsed.value) / 1e18;
        expect(Math.abs(back - n)).toBeLessThanOrEqual(1e-18 + n * 1e-15);
      }),
    );
  });
});

describe("ratioE18", () => {
  it("divides two prices, floored", () => {
    expect(ratioE18(priceE18(150n * 10n ** 18n), priceE18(10n ** 18n))).toBe(150n * 10n ** 18n);
    expect(ratioE18(priceE18(10n ** 18n), priceE18(3n * 10n ** 18n))).toBe(
      333_333_333_333_333_333n,
    );
    expect(ratioE18(priceE18(1n), priceE18(10n ** 30n))).toBeNull();
  });
});
