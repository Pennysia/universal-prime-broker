import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type CentiBps,
  type Mint,
  mint,
  type Price,
  type PriceE18,
  raw,
  unixMs,
} from "./model/amount";
import type { Observed } from "./model/observed";
import type { ReferenceMethod } from "./model/report";
import {
  addBands,
  BAND_FLOOR_CENTI_BPS,
  type BandPoint,
  bandFloor,
  bandFromWindow,
  bandUsd,
  costClass,
  DUST_USD,
  fillCost,
  guardReason,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_FLAT_POINTS,
  plausibleLimit,
} from "./report-math";

const E18 = 10n ** 18n;
const p = (n: bigint) => n as PriceE18;
const centi = (n: bigint) => n as CentiBps;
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

  it("a deep pool's flat window of enough points gets the floor (decision 0006, rule 5)", () => {
    const flat = (n: number) => Array.from({ length: n }, () => candle(5n * E18, 5n * E18));
    const deep = { deepPool: true };
    expect(MIN_FLAT_POINTS).toBe(3);
    expect(bandFromWindow(flat(3), p(5n * E18), "pair_1m", deep)).toEqual({
      bandCentiBps: BAND_FLOOR_CENTI_BPS.candles,
      distinctPrices: 1,
    });
    expect(bandFromWindow(flat(3), p(5n * E18), "prior_trade", deep).bandCentiBps).toBe(
      BAND_FLOOR_CENTI_BPS.prior_trade,
    );
    // Too few points, a pool not known to be deep, or a flat price that is not the reference.
    expect(bandFromWindow(flat(2), p(5n * E18), "pair_1m", deep).bandCentiBps).toBeNull();
    expect(bandFromWindow(flat(3), p(5n * E18), "pair_1m").bandCentiBps).toBeNull();
    expect(bandFromWindow(flat(3), p(5n * E18), "pair_1m", { deepPool: false }).bandCentiBps).toBe(
      null,
    );
    expect(bandFromWindow(flat(3), p(6n * E18), "pair_1m", deep).bandCentiBps).toBeNull();
    expect(bandFromWindow([], p(5n * E18), "pair_1m", deep).bandCentiBps).toBeNull();
    // A varied window is unchanged by the option.
    const varied = [candle(101n * E18, 100n * E18), candle(103n * E18, 101n * E18)];
    expect(bandFromWindow(varied, p(100n * E18), "usd_1m", deep)).toEqual(
      bandFromWindow(varied, p(100n * E18), "usd_1m"),
    );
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
        // In a deep pool the band is null only for a window too thin to show a stable price.
        const deep = bandFromWindow(points, p(close), method, { deepPool: true }).bandCentiBps;
        if (distinctPrices >= 2) expect(deep).toBe(bandCentiBps);
        if (deep !== null) expect(deep >= bandFloor(method)).toBe(true);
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

describe("fillCost", () => {
  const SOL = mint("So11111111111111111111111111111111111111112");
  const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  const T = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));

  function observed(value: bigint, base: Mint, quote: Price["quote"]): Observed<Price> {
    return {
      value: { value: value as PriceE18, base, quote },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: T,
      fetchedAt: T,
    };
  }

  const sell = { mint: SOL, raw: raw("1000000000"), decimals: 9 };
  const landed = (n: bigint) => ({ mint: USDC, raw: raw(n), decimals: 6 });
  const reference = (band: bigint | null, buyUsd = true) => ({
    price: observed(150n * E18, SOL, USDC), // 150 USDC per SOL
    bandCentiBps: band as CentiBps | null,
    buyUsd: buyUsd ? observed(E18, USDC, "usd") : null,
  });

  it("measures a cost above the band", () => {
    expect(fillCost(sell, landed(148_500_000n), reference(5_000n))).toEqual({
      marketOut: 150_000_000n,
      vsMarketCentiBps: 10_000n, // 100 bps worse
      costUsd: 1_500_000_000_000_000_000n, // $1.50
      lowerBoundCentiBps: 5_000n,
      class: "cost",
    });
  });

  it("classes improvement and noise by ±band", () => {
    const better = fillCost(sell, landed(151_500_000n), reference(5_000n));
    expect(better.class).toBe("improvement");
    expect(better.costUsd).toBe(-1_500_000_000_000_000_000n);
    expect(fillCost(sell, landed(149_400_000n), reference(5_000n)).class).toBe("noise");
    expect(fillCost(sell, landed(149_250_000n), reference(5_000n)).class).toBe("noise"); // = band
  });

  it("classes vsMarket exactly at −band as noise, and one past it as improvement", () => {
    // 150,750,000 against a market of 150,000,000 is exactly 50 bps better
    const atEdge = fillCost(sell, landed(150_750_000n), reference(5_000n));
    expect(atEdge.vsMarketCentiBps).toBe(-5_000n);
    expect(atEdge.class).toBe("noise");
    const band = 5_000n as CentiBps;
    expect(costClass(-5_000n as CentiBps, band)).toBe("noise");
    expect(costClass(5_000n as CentiBps, band)).toBe("noise");
    expect(costClass(-5_001n as CentiBps, band)).toBe("improvement");
    expect(costClass(5_001n as CentiBps, band)).toBe("cost");
  });

  it("rounds toward worse: marketOut down, costUsd up", () => {
    // 150.0000005 USDC per SOL: 1 SOL is worth 150,000,000.5 raw USDC → 150,000,000
    const ref = {
      ...reference(5_000n),
      price: observed(150_000_000_500_000_000_000n, SOL, USDC),
      buyUsd: observed(E18 - 1n, USDC, "usd"), // $0.999999999999999999
    };
    const cost = fillCost(sell, landed(148_500_000n), ref);
    expect(cost.marketOut).toBe(150_000_000n);
    // 1,500,000 raw × $0.999999999999999999 = $1.4999999999999999985 → up
    expect(cost.costUsd).toBe(1_499_999_999_999_999_999n);
    // an improvement is rounded up too, toward a smaller gain
    const gain = fillCost(sell, landed(151_500_000n), ref);
    expect(gain.costUsd).toBe(-1_499_999_999_999_999_998n);
  });

  it("keeps the cost but no class for a thin pool, and no dollars without a USD price", () => {
    const thin = fillCost(sell, landed(148_500_000n), reference(null));
    expect(thin.vsMarketCentiBps).toBe(10_000n);
    expect(thin.class).toBeNull();
    expect(thin.lowerBoundCentiBps).toBeNull();
    expect(fillCost(sell, landed(148_500_000n), reference(5_000n, false)).costUsd).toBeNull();
  });

  it("is all null without a reference, and refuses a reference in another mint", () => {
    expect(fillCost(sell, landed(1n), null)).toEqual({
      marketOut: null,
      vsMarketCentiBps: null,
      costUsd: null,
      lowerBoundCentiBps: null,
      class: null,
    });
    const wrong = { ...reference(1_000n), price: observed(E18, SOL, SOL) };
    expect(() => fillCost(sell, landed(1n), wrong)).toThrow(/unit/);
  });

  it("keeps class, band and dollar sign consistent", () => {
    const arb = fc.record({
      sold: fc.bigInt({ min: 1n, max: 10n ** 15n }),
      got: fc.bigInt({ min: 0n, max: 10n ** 15n }),
      price: fc.bigInt({ min: 10n ** 12n, max: 10n ** 24n }),
      band: fc.option(fc.bigInt({ min: 1n, max: 100_000n })),
    });
    fc.assert(
      fc.property(arb, ({ sold, got, price, band }) => {
        const ref = { ...reference(band), price: observed(price, SOL, USDC) };
        const cost = fillCost({ ...sell, raw: raw(sold) }, landed(got), ref);
        const vs = cost.vsMarketCentiBps;
        if (vs === null || band === null) {
          expect(cost.class).toBeNull();
        } else {
          const expected = vs > band ? "cost" : vs < -band ? "improvement" : "noise";
          expect(cost.class).toBe(expected);
          expect(cost.lowerBoundCentiBps).toBe(vs - band);
        }
        if (vs !== null && cost.costUsd !== null) {
          if (vs > 0n) expect(cost.costUsd > 0n).toBe(true);
          if (vs < 0n) expect(cost.costUsd <= 0n).toBe(true);
        }
      }),
    );
  });
});

describe("bandUsd", () => {
  it("values the band of a fill in dollars, rounded up", () => {
    const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const usd: Price = { value: E18 as PriceE18, base: USDC, quote: "usd" };
    // 150 USDC × 50 bps = 0.75 USDC
    expect(bandUsd(raw(150_000_000n), 5_000n as CentiBps, { mint: USDC, decimals: 6 }, usd)).toBe(
      750_000_000_000_000_000n,
    );
  });

  it("rounds both steps up (the worst case is never understated)", () => {
    const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const usd: Price = { value: (E18 - 1n) as PriceE18, base: USDC, quote: "usd" };
    // 150,000,001 × 50 bps = 750,000.005 raw → 750,001; × $0.999999999999999999 → up
    expect(bandUsd(raw(150_000_001n), 5_000n as CentiBps, { mint: USDC, decimals: 6 }, usd)).toBe(
      750_001_000_000_000_000n,
    );
  });
});

const BUY = { mint: mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), decimals: 6 };

describe("guardReason (decision 0006)", () => {
  const cost = {
    marketOut: null,
    vsMarketCentiBps: null,
    costUsd: null,
    lowerBoundCentiBps: null,
    class: null,
  };
  it("is volatile only above a 10% band; a null band is never volatile", () => {
    expect(MAX_BAND_CENTI_BPS).toBe(100_000n);
    const ref = (band: bigint | null) => ({
      bandCentiBps: band === null ? null : centi(band),
      buyUsd: null,
    });
    expect(guardReason(ref(100_000n), cost, BUY)).toBeNull();
    expect(guardReason(ref(100_001n), cost, BUY)).toBe("volatile");
    expect(guardReason(ref(null), cost, BUY)).toBeNull();
    expect(guardReason(null, cost, BUY)).toBeNull();
  });

  it("is dust when the sell side is worth under $1 at the reference, never without a price", () => {
    expect(DUST_USD).toBe(E18);
    const usd: Observed<Price> = {
      value: { value: p(E18), base: BUY.mint, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: unixMs(0),
      fetchedAt: unixMs(0),
    };
    const ref = { bandCentiBps: centi(1_000n), buyUsd: usd };
    const out = (n: bigint) => ({ ...cost, marketOut: raw(n) });
    expect(guardReason(ref, out(999_999n), BUY)).toBe("dust"); // $0.999999
    expect(guardReason(ref, out(1_000_000n), BUY)).toBeNull(); // $1.00
    expect(guardReason({ ...ref, buyUsd: null }, out(1n), BUY)).toBeNull();
    expect(guardReason(ref, cost, BUY)).toBeNull();
  });

  it("is not_comparable beyond max(10 × band, 25%), in either direction", () => {
    expect(plausibleLimit(centi(1_000n))).toBe(250_000n); // 0.1% band: 25%
    expect(plausibleLimit(centi(31_000n))).toBe(310_000n); // 3.1% band: 31%
    const ref = (band: bigint) => ({ bandCentiBps: centi(band), buyUsd: null });
    const vs = (n: bigint) => ({ ...cost, vsMarketCentiBps: centi(n) });
    expect(guardReason(ref(1_000n), vs(-1_920_000n), BUY)).toBe("not_comparable"); // −192%
    expect(guardReason(ref(1_000n), vs(250_000n), BUY)).toBeNull(); // exactly 25%
    expect(guardReason(ref(1_000n), vs(250_001n), BUY)).toBe("not_comparable");
    expect(guardReason(ref(31_000n), vs(-30_000n), BUY)).toBeNull(); // −3% at 3.1%
    expect(guardReason(ref(31_000n), vs(-310_001n), BUY)).toBe("not_comparable");
    // The band cap comes first: a 15% band is volatile whatever the gap.
    expect(guardReason(ref(150_000n), vs(-1_920_000n), BUY)).toBe("volatile");
  });

  it("judges a thin reference (null band) for dust and against the 25% floor", () => {
    expect(plausibleLimit(null)).toBe(IMPLAUSIBLE_FLOOR_CENTI_BPS);
    const usd: Observed<Price> = {
      value: { value: p(E18), base: BUY.mint, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: unixMs(0),
      fetchedAt: unixMs(0),
    };
    const thin = { bandCentiBps: null, buyUsd: usd };
    const at = (out: bigint, gap: bigint) => ({
      ...cost,
      marketOut: raw(out),
      vsMarketCentiBps: centi(gap),
    });
    expect(guardReason(thin, at(10_000_000n, -6_370_000n), BUY)).toBe("not_comparable"); // −637%
    expect(guardReason(thin, at(10_000_000n, 250_000n), BUY)).toBeNull(); // exactly 25%
    expect(guardReason(thin, at(10_000_000n, -250_001n), BUY)).toBe("not_comparable");
    expect(guardReason(thin, at(999_999n, 0n), BUY)).toBe("dust");
  });
});
