import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatAmount, formatScaled, groupThousands } from "./format";

/** Reads display text back into an exact fraction numerator at `scale` (test helper). */
function readBack(text: string, scale: number): bigint {
  const plain = text
    .replaceAll(",", "")
    .replace("−", "-")
    .replace(/0\.0([₀-₉]+)/, (_m, sub: string) => {
      const zeros = Array.from(sub, (c) => c.charCodeAt(0) - 0x2080).join("");
      return `0.${"0".repeat(Number.parseInt(zeros, 10))}`;
    });
  const [whole = "0", fraction = ""] = plain.replace("-", "").split(".");
  const value = BigInt(whole + fraction.padEnd(scale, "0").slice(0, scale));
  return plain.startsWith("-") ? -value : value;
}

describe("formatAmount", () => {
  it.each([
    [0n, 6, "0"],
    [1n, 0, "1"],
    [1_000_000n, 6, "1"],
    [1_234_567_890n, 6, "1,234.56"],
    [123_456_789_000_000n, 6, "123,456,789"],
    [1_500_000n, 6, "1.5"],
    [123_456n, 6, "0.123456"],
    [1_234_567n, 7, "0.123456"],
    [123n, 6, "0.000123"],
    [123n, 9, "0.0₆123"],
    [12_345_678n, 18, "0.0₁₀123456"],
    [1n, 18, "0.0₁₇1"],
    [10n ** 30n, 0, "1,000,000,000,000,000,000,000,000,000,000"],
    [-1_500_000n, 6, "−1.5"],
    [-123n, 9, "−0.0₆123"],
  ])("%s at %s decimals → %s", (raw, decimals, text) => {
    expect(formatAmount(raw, decimals)).toBe(text);
  });

  it("prints unknown as a dash", () => {
    expect(formatAmount(null, 6)).toBe("—");
  });

  it("refuses a bad scale", () => {
    expect(() => formatScaled(1n, -1)).toThrow(RangeError);
  });

  it("groups thousands", () => {
    expect(groupThousands("1")).toBe("1");
    expect(groupThousands("1000")).toBe("1,000");
    expect(groupThousands("12345678")).toBe("12,345,678");
  });

  it("never writes e notation from 1e-12 to 1e12, and truncates within 6 significant digits", () => {
    const case_ = fc
      .tuple(fc.integer({ min: 0, max: 18 }), fc.integer({ min: -12, max: 11 }))
      .chain(([decimals, exponent]) => {
        // a value in [10^exponent, 10^(exponent+1)) whole tokens, as raw at `decimals`
        const low = exponent + decimals;
        if (low < 0) return fc.constant(null);
        const min = 10n ** BigInt(low);
        return fc.bigInt({ min, max: min * 10n - 1n }).map((raw) => ({ raw, decimals }));
      })
      .filter((c): c is { raw: bigint; decimals: number } => c !== null);
    fc.assert(
      fc.property(case_, ({ raw, decimals }) => {
        const text = formatAmount(raw, decimals);
        expect(text).toMatch(/^[\d,]+(\.[\d₀-₉]+)?$/);
        expect(text).not.toMatch(/e/i);
        const back = readBack(text, decimals);
        expect(back <= raw).toBe(true);
        // truncated to ≥ 6 significant digits: relative error below 1e-5
        expect((raw - back) * 100_000n < raw).toBe(true);
      }),
    );
  });
});
