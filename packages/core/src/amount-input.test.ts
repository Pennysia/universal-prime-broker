import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseAmountInput } from "./amount-input";
import { toDecimalString } from "./decimal";
import { groupThousands } from "./format";
import { U64_MAX } from "./model/amount";

describe("parseAmountInput", () => {
  it.each([
    ["1", 9, 1_000_000_000n],
    ["1.5", 9, 1_500_000_000n],
    [".5", 9, 500_000_000n],
    ["0.5", 9, 500_000_000n],
    ["1.", 9, 1_000_000_000n],
    ["007", 0, 7n],
    ["1,000", 6, 1_000_000_000n],
    ["1,234,567.89", 2, 123_456_789n],
    ["  42  ", 0, 42n],
    ["0", 9, 0n],
    ["1.500", 1, 15n],
    ["0.000000001", 9, 1n],
    ["1234567890123456789", 0, 1_234_567_890_123_456_789n],
    ["18446744073709551615", 0, U64_MAX],
    ["18446744073.709551615", 9, U64_MAX],
  ])("%j at %s decimals → %s", (text, decimals, raw) => {
    expect(parseAmountInput(text, decimals)).toEqual({ ok: true, raw });
  });

  it.each([
    ["", 9, "empty"],
    ["   ", 9, "empty"],
    [".", 9, "invalid"],
    ["-1", 9, "invalid"],
    ["+1", 9, "invalid"],
    ["1e3", 9, "invalid"],
    ["1,5", 9, "invalid"],
    ["1,00", 9, "invalid"],
    ["10,00,000", 9, "invalid"],
    [",100", 9, "invalid"],
    ["1.2.3", 9, "invalid"],
    ["1 000", 9, "invalid"],
    ["abc", 9, "invalid"],
    ["NaN", 9, "invalid"],
    ["1".repeat(65), 0, "invalid"],
    ["0.5", 0, "too_many_decimals"],
    ["0.0000000001", 9, "too_many_decimals"],
    ["1.25", 1, "too_many_decimals"],
    ["1234567890123456789", 9, "too_large"],
    ["18446744073709551616", 0, "too_large"],
  ])("%j at %s decimals → %s", (text, decimals, reason) => {
    expect(parseAmountInput(text, decimals)).toEqual({ ok: false, reason });
  });

  it("refuses decimals outside 0..18", () => {
    expect(() => parseAmountInput("1", 19)).toThrow(RangeError);
  });

  it("reads back exact decimal text, with or without thousands separators", () => {
    const arb = fc.record({
      raw: fc.bigInt({ min: 0n, max: U64_MAX }),
      decimals: fc.integer({ min: 0, max: 18 }),
    });
    fc.assert(
      fc.property(arb, ({ raw, decimals }) => {
        const text = toDecimalString(raw, decimals);
        expect(parseAmountInput(text, decimals)).toEqual({ ok: true, raw });
        const [whole = "", fraction] = text.split(".");
        const grouped =
          groupThousands(whole) + (fraction === undefined ? "" : ".".concat(fraction));
        expect(parseAmountInput(grouped, decimals)).toEqual({ ok: true, raw });
      }),
    );
  });

  it("refuses the display form with subscript zeros rather than misreading it", () => {
    expect(parseAmountInput("0.0₄1", 9)).toEqual({ ok: false, reason: "invalid" });
  });
});
