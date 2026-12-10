import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CentiBps, PriceE18 } from "./model/amount";
import type { ReferenceMethod } from "./model/report";
import {
  addBands,
  BAND_FLOOR_CENTI_BPS,
  type BandPoint,
  bandFloor,
  bandFromWindow,
} from "./report-math";

const E18 = 10n ** 18n;
const p = (n: bigint) => n as PriceE18;
const candle = (high: bigint, low: bigint): BandPoint => ({ high: p(high), low: p(low) });
const METHODS: ReferenceMethod[] = ["pair_1s", "pair_1m", "usd_1s", "usd_1m", "prior_trade"];

describe("bandFromWindow", () => {
  it("is half the window's range over the close, in centi-bps", () => {
    // range 100 → 102 around a close of 101: half of 2/101 = 99.0099 bps → 990,100 / 100 rounded up
    const band = bandFromWindow([candle(102n * E18, 100n * E18)], p(101n * E18), "pair_1m");
    expect(band).toEqual({ bandCentiBps: 9_901n, distinctPrices: 2 });
  });

  it("uses the highest high and lowest low across candles", () => {
    const points = [candle(101n * E18, 100n * E18), candle(103n * E18, 101n * E18)];
    const band = bandFromWindow(points, p(100n * E18), "usd_1m");
    expect(band).toEqual({ bandCentiBps: 15_000n, distinctPrices: 3 });
  });

  it("applies the method's floor: 10 bps for candles, 50 bps for a prior trade", () => {
    const tight = [candle(100_001n * E18, 100_000n * E18)]; // 0.5 bps half-range
    expect(bandFromWindow(tight, p(100_000n * E18), "pair_1s").bandCentiBps).toBe(1_000n);
    expect(bandFromWindow(tight, p(100_000n * E18), "prior_trade").bandCentiBps).toBe(5_000n);
    expect(bandFloor("usd_1s")).toBe(BAND_FLOOR_CENTI_BPS.candles);
  });

  it("is null for a single-price window or no candles (thin pool)", () => {
    const flat = [candle(5n * E18, 5n * E18), candle(5n * E18, 5n * E18)];
    expect(bandFromWindow(flat, p(5n * E18), "pair_1m")).toEqual({
      bandCentiBps: null,
      distinctPrices: 1,
    });
    expect(bandFromWindow([], p(5n * E18), "pair_1m")).toEqual({
      bandCentiBps: null,
      distinctPrices: 0,
    });
  });

  it("refuses malformed candles and a non-positive close", () => {
    expect(() => bandFromWindow([candle(1n, 2n)], p(1n), "pair_1m")).toThrow(RangeError);
    expect(() => bandFromWindow([candle(1n, 0n)], p(1n), "pair_1m")).toThrow(RangeError);
    expect(() => bandFromWindow([candle(2n, 1n)], p(0n), "pair_1m")).toThrow(RangeError);
  });

  it("never returns a band of 0 or below the floor", () => {
    const point = fc
      .tuple(fc.bigInt({ min: 1n, max: 10n ** 24n }), fc.bigInt({ min: 0n, max: 10n ** 22n }))
      .map(([low, spread]) => candle(low + spread, low));
    const arb = fc.record({
      points: fc.array(point, { maxLength: 12 }),
      close: fc.bigInt({ min: 1n, max: 10n ** 24n }),
      method: fc.constantFrom(...METHODS),
    });
    fc.assert(
      fc.property(arb, ({ points, close, method }) => {
        const { bandCentiBps, distinctPrices } = bandFromWindow(points, p(close), method);
        expect(bandCentiBps === null).toBe(distinctPrices < 2);
        if (bandCentiBps !== null) {
          expect(bandCentiBps > 0n).toBe(true);
          expect(bandCentiBps >= bandFloor(method)).toBe(true);
        }
      }),
    );
  });
});

describe("addBands", () => {
  it("adds the two USD legs, null when either is null", () => {
    expect(addBands(1_000n as CentiBps, 2_500n as CentiBps)).toBe(3_500n);
    expect(addBands(null, 2_500n as CentiBps)).toBeNull();
    expect(addBands(1_000n as CentiBps, null)).toBeNull();
  });
});
