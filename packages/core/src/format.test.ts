import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatAmount,
  formatBps,
  formatPrice,
  formatScaled,
  formatUsd,
  groupThousands,
  toPlotNumber,
} from "./format";
import { type CentiBps, mint, type PriceE18, type UsdE18 } from "./model/amount";

const E18 = 10n ** 18n;
const usd = (n: bigint) => n as UsdE18;
const cbps = (n: bigint) => n as CentiBps;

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

describe("formatUsd", () => {
  it.each([
    [null, "—"],
    [0n, "$0.00"],
    [E18, "$1.00"],
    [1_234_567n * 10n ** 16n, "$12,345.67"],
    [1_005n * 10n ** 15n, "$1.01"],
    [1_004n * 10n ** 15n, "$1.00"],
    [5n * 10n ** 15n, "$0.01"],
    [4_567n * 10n ** 12n, "$0.00456"],
    [123n * 10n ** 11n, "$0.0₄123"],
    [-3_100n * 10n ** 15n, "−$3.10"],
    [-123n * 10n ** 11n, "−$0.0₄123"],
    [10n ** 15n * E18, "$1,000,000,000,000,000.00"],
  ])("%s → %s", (value, text) => {
    expect(formatUsd(value === null ? null : usd(value))).toBe(text);
  });
});

describe("formatPrice", () => {
  const SOL = mint("So11111111111111111111111111111111111111112");
  const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

  it("prints USD prices with a dollar sign and token prices with the quote symbol", () => {
    const value = 150_253_400_000_000_000_000n as PriceE18;
    expect(formatPrice({ value, base: SOL, quote: "usd" })).toBe("$150.253");
    expect(formatPrice({ value, base: SOL, quote: USDC }, "USDC")).toBe("150.253 USDC");
    expect(formatPrice({ value, base: SOL, quote: USDC })).toBe("150.253");
    const tiny = 12_300_000n as PriceE18; // 1.23e-11
    expect(formatPrice({ value: tiny, base: USDC, quote: "usd" })).toBe("$0.0₁₀123");
    expect(formatPrice(null)).toBe("—");
  });
});

describe("formatBps", () => {
  it.each([
    [null, "—"],
    [0n, "0.0 bps"],
    [830n, "8.3 bps"],
    [835n, "8.4 bps"],
    [-835n, "−8.4 bps"],
    [9_994n, "99.9 bps"],
    [9_995n, "1.00 %"],
    [41_000n, "4.10 %"],
    [-41_049n, "−4.10 %"],
    [1_000_000n, "100.00 %"],
    [10n ** 12n, "100,000,000.00 %"],
  ])("%s → %s", (value, text) => {
    expect(formatBps(value === null ? null : cbps(value))).toBe(text);
  });
});

describe("formatAge", () => {
  it.each([
    [null, "exact", "—"],
    [Number.NaN, "exact", "—"],
    [14_999, "exact", "14 s"],
    [63_001, "upper", "≤ 64 s"],
    [-2_000, "exact", "0 s"],
    [119_999, "exact", "119 s"],
    [180_000, "exact", "3 min"],
    [180_001, "upper", "≤ 4 min"],
    [7_200_000, "exact", "2 h"],
    [3_600_000_000_000, "exact", "1,000,000 h"],
  ] as const)("%s ms (%s) → %s", (ms, bound, text) => {
    expect(formatAge(ms, bound)).toBe(text);
  });
});

describe("toPlotNumber", () => {
  it("converts centi-bps to bps for geometry", () => {
    expect(toPlotNumber(cbps(830n))).toBe(8.3);
    expect(toPlotNumber(cbps(-1_000_000n))).toBe(-10_000);
  });
});
