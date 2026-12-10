import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ceilDiv,
  convert,
  crossPrice,
  diffCentiBps,
  divide,
  floorAfterSlippage,
  floorDiv,
  mulDiv,
  rawToUsd,
  usdToRaw,
} from "./bps";
import {
  MAX_SLIPPAGE_BPS,
  mint,
  type Price,
  type PriceE18,
  type Raw,
  raw,
  U64_MAX,
  type UsdE18,
} from "./model/amount";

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

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const E18 = 10n ** 18n;
const price = (value: bigint, base = SOL, quote: Price["quote"] = USDC): Price => ({
  value: value as PriceE18,
  base,
  quote,
});

describe("convert", () => {
  it("converts at a price per whole token across decimals", () => {
    const solUsdc = price(150_250_000_000_000_000_000n); // 150.25 USDC per SOL
    expect(convert({ mint: SOL, raw: raw("1000000000") }, 9, solUsdc, 6, "floor")).toEqual({
      mint: USDC,
      raw: 150_250_000n,
    });
    // 1 lamport is worth 0.00015025 USDC raw units: floor 0, ceil 1
    expect(convert({ mint: SOL, raw: raw("1") }, 9, solUsdc, 6, "floor")?.raw).toBe(0n);
    expect(convert({ mint: SOL, raw: raw("1") }, 9, solUsdc, 6, "ceil")?.raw).toBe(1n);
  });

  it("refuses a price for another mint or in USD", () => {
    const amount = { mint: USDC, raw: raw("1") };
    expect(() => convert(amount, 6, price(E18), 9, "floor")).toThrow(/unit mismatch/);
    const usd = price(E18, USDC, "usd");
    expect(() => convert(amount, 6, usd, 6, "floor")).toThrow(/unit mismatch/);
    expect(() => convert(amount, 19, price(E18, USDC, SOL), 9, "floor")).toThrow(RangeError);
  });

  it("is null above u64", () => {
    const huge = price(10n ** 40n);
    expect(convert({ mint: SOL, raw: raw(U64_MAX) }, 0, huge, 0, "floor")).toBeNull();
  });

  it("is within one raw unit of the exact value for decimals 0..18", () => {
    const dec = fc.integer({ min: 0, max: 18 });
    const priceValue = fc.bigInt({ min: 1_000_000n, max: 10n ** 30n });
    fc.assert(
      fc.property(rawAmount, dec, dec, priceValue, (amount, from, to, p) => {
        const floor = convert({ mint: SOL, raw: amount }, from, price(p), to, "floor");
        const ceil = convert({ mint: SOL, raw: amount }, from, price(p), to, "ceil");
        const num = amount * 10n ** BigInt(to) * p;
        const den = 10n ** BigInt(from) * E18;
        if (floor !== null) {
          expect(floor.raw * den <= num && num < (floor.raw + 1n) * den).toBe(true);
        }
        if (floor !== null && ceil !== null) {
          expect(ceil.raw - floor.raw).toBe(num % den === 0n ? 0n : 1n);
        }
      }),
    );
  });
});

describe("rawToUsd and usdToRaw", () => {
  const solUsd = price(150n * E18, SOL, "usd");

  it("values signed amounts in USD × 1e18", () => {
    expect(rawToUsd({ mint: SOL, raw: 2_000_000_000n }, 9, solUsd, "floor")).toBe(300n * E18);
    expect(rawToUsd({ mint: SOL, raw: -1n }, 9, solUsd, "floor")).toBe(-150_000_000_000n);
    expect(rawToUsd({ mint: SOL, raw: -1n }, 9, price(1n, SOL, "usd"), "ceil")).toBe(0n);
    expect(rawToUsd({ mint: SOL, raw: -1n }, 9, price(1n, SOL, "usd"), "floor")).toBe(-1n);
  });

  it("converts USD back to a raw amount of the priced mint", () => {
    expect(usdToRaw((300n * E18) as UsdE18, 9, solUsd, "floor")).toEqual({
      mint: SOL,
      raw: 2_000_000_000n,
    });
    expect(usdToRaw(-1n as UsdE18, 9, solUsd, "floor")).toBeNull();
  });

  it("refuses non-USD prices and other mints", () => {
    expect(() => rawToUsd({ mint: SOL, raw: 1n }, 9, price(E18), "floor")).toThrow(/unit/);
    expect(() => rawToUsd({ mint: USDC, raw: 1n }, 6, solUsd, "floor")).toThrow(/unit/);
    expect(() => usdToRaw(1n as UsdE18, 9, price(E18), "floor")).toThrow(/unit/);
  });
});

describe("crossPrice", () => {
  it("divides two USD legs into a token price", () => {
    const solUsd = price(150n * E18, SOL, "usd");
    const usdcUsd = price(999_800_000_000_000_000n, USDC, "usd"); // 0.9998
    const cross = crossPrice(solUsd, usdcUsd, "floor");
    expect(cross?.base).toBe(SOL);
    expect(cross?.quote).toBe(USDC);
    expect(cross?.value).toBe((150n * E18 * E18) / 999_800_000_000_000_000n);
  });

  it("is null below 1e-12 and refuses non-USD legs", () => {
    const tiny = price(1_000_000n, USDC, "usd");
    expect(crossPrice(tiny, price(2n * E18, SOL, "usd"), "floor")).toBeNull();
    expect(() => crossPrice(price(E18), price(E18), "floor")).toThrow(/unit/);
  });
});
