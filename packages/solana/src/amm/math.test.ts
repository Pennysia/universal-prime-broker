import { describe, expect, it } from "vitest";
import {
  CLMM_FEE_DENOMINATOR,
  deltaAmountA,
  deltaAmountB,
  MAX_SQRT_PRICE_X64,
  MIN_SQRT_PRICE_X64,
  quoteClmmSingleStep,
  sqrtPriceToNext,
} from "./clmm";
import { quoteConstantProduct } from "./cpmm";
import { binPriceQ64, DLMM_FEE_PRECISION, DLMM_MAX_FEE_RATE, quoteDlmmBins } from "./dlmm";
import { ORDERBOOK_PRICE_SCALE, quoteOrderbookLevels } from "./orderbook";
import { computeInvariantD, computeReserveY, quoteStableSwap } from "./stableswap";
import { U64_MAX } from "./types";

describe("constant-product AMM math", () => {
  it("computes exact bigint quote, ceil fee, floor output, and preserves k' >= k", () => {
    const reserveIn = 1_000_000_000n;
    const reserveOut = 2_000_000_000n;
    const amountIn = 10_000_001n;
    const quote = quoteConstantProduct({
      amountIn,
      reserveIn,
      reserveOut,
      feeNumerator: 25n,
      feeDenominator: 10_000n,
      slippageBps: 50n,
    });
    expect(quote).not.toBeNull();
    if (!quote) return;

    // ceil(10_000_001 * 25 / 10_000) = ceil(25000.0025) = 25001 (rounds up against trader)
    expect(quote.feeAmount).toBe(25_001n);
    const netIn = amountIn - quote.feeAmount;
    const expectedOut = (netIn * reserveOut) / (reserveIn + netIn);
    expect(quote.amountOut).toBe(expectedOut);
    expect(quote.minOut).toBe((expectedOut * 9_950n) / 10_000n);
    expect(quote.priceImpactBps).toBeGreaterThan(0n);

    // Conservation: k' >= k
    expect((reserveIn + netIn) * (reserveOut - quote.amountOut)).toBeGreaterThanOrEqual(
      reserveIn * reserveOut,
    );
  });

  it("is monotonic in amountIn, fee rate, and slippageBps", () => {
    const sizes = [1_000n, 10_000n, 100_000n, 1_000_000n, 50_000_000n];
    let prevOut = 0n;
    for (const amountIn of sizes) {
      const q = quoteConstantProduct({
        amountIn,
        reserveIn: 500_000_000n,
        reserveOut: 500_000_000n,
        feeNumerator: 30n,
        feeDenominator: 10_000n,
        slippageBps: 100n,
      });
      expect(q).not.toBeNull();
      if (!q) return;
      expect(q.amountOut).toBeGreaterThan(prevOut);
      expect(q.amountOut).toBeLessThan(500_000_000n);
      prevOut = q.amountOut;
    }

    const lowFee = quoteConstantProduct({
      amountIn: 1_000_000n,
      reserveIn: 100_000_000n,
      reserveOut: 100_000_000n,
      feeNumerator: 10n,
      feeDenominator: 10_000n,
      slippageBps: 50n,
    });
    const highFee = quoteConstantProduct({
      amountIn: 1_000_000n,
      reserveIn: 100_000_000n,
      reserveOut: 100_000_000n,
      feeNumerator: 100n,
      feeDenominator: 10_000n,
      slippageBps: 50n,
    });
    expect(lowFee && highFee && highFee.amountOut < lowFee.amountOut).toBe(true);
  });

  it("fails closed on paused, zero reserves, dust consumed by fee, overflow, and bad params", () => {
    const base = {
      amountIn: 1_000n,
      reserveIn: 1_000_000n,
      reserveOut: 1_000_000n,
      feeNumerator: 25n,
      feeDenominator: 10_000n,
      slippageBps: 50n,
    };
    expect(quoteConstantProduct({ ...base, paused: true })).toBeNull();
    expect(quoteConstantProduct({ ...base, reserveIn: 0n })).toBeNull();
    expect(quoteConstantProduct({ ...base, reserveOut: 0n })).toBeNull();
    expect(quoteConstantProduct({ ...base, amountIn: 0n })).toBeNull();
    expect(quoteConstantProduct({ ...base, amountIn: 1n })).toBeNull(); // ceil fee = 1n -> net = 0n
    expect(quoteConstantProduct({ ...base, amountIn: U64_MAX + 1n })).toBeNull();
    expect(quoteConstantProduct({ ...base, feeNumerator: 10_000n })).toBeNull();
    expect(quoteConstantProduct({ ...base, feeDenominator: 0n })).toBeNull();
    expect(quoteConstantProduct({ ...base, slippageBps: 10_001n })).toBeNull();
  });
});

describe("CLMM Q64.64 concentrated liquidity math", () => {
  const ONE_Q64 = 1n << 64n;
  const LIQUIDITY = 1_000_000_000_000n;

  it("moves sqrtPrice in the right direction and computes single-step quotes for A->B and B->A", () => {
    const stepAB = quoteClmmSingleStep({
      amountIn: 1_000_000n,
      sqrtPriceX64: ONE_Q64,
      sqrtPriceTargetX64: (ONE_Q64 * 90n) / 100n,
      liquidity: LIQUIDITY,
      feeRate: 3_000n, // 30 bps
      aToB: true,
      slippageBps: 50n,
    });
    expect(stepAB).not.toBeNull();
    if (!stepAB) return;
    expect(stepAB.reachedTarget).toBe(false);
    expect(stepAB.nextSqrtPriceX64).toBeLessThan(ONE_Q64);
    expect(stepAB.amountConsumed).toBe(1_000_000n);
    expect(stepAB.feeAmount).toBeGreaterThanOrEqual(3_000n);
    expect(stepAB.amountOut).toBeLessThan(1_000_000n);

    const stepBA = quoteClmmSingleStep({
      amountIn: 1_000_000n,
      sqrtPriceX64: ONE_Q64,
      sqrtPriceTargetX64: (ONE_Q64 * 110n) / 100n,
      liquidity: LIQUIDITY,
      feeRate: 3_000n,
      aToB: false,
      slippageBps: 50n,
    });
    expect(stepBA).not.toBeNull();
    if (!stepBA) return;
    expect(stepBA.reachedTarget).toBe(false);
    expect(stepBA.nextSqrtPriceX64).toBeGreaterThan(ONE_Q64);
    expect(stepBA.amountOut).toBeGreaterThan(0n);
  });

  it("caps consumption cleanly when reaching target tick price with ceil fee", () => {
    const tightTarget = ONE_Q64 - (ONE_Q64 >> 16n);
    const step = quoteClmmSingleStep({
      amountIn: 50_000_000_000n,
      sqrtPriceX64: ONE_Q64,
      sqrtPriceTargetX64: tightTarget,
      liquidity: LIQUIDITY,
      feeRate: 3_000n,
      aToB: true,
      slippageBps: 25n,
    });
    expect(step).not.toBeNull();
    if (!step) return;
    expect(step.reachedTarget).toBe(true);
    expect(step.nextSqrtPriceX64).toBe(tightTarget);
    expect(step.amountConsumed).toBeLessThan(50_000_000_000n);
    const expectedNet = deltaAmountA(ONE_Q64, tightTarget, LIQUIDITY, true);
    const expectedOut = deltaAmountB(ONE_Q64, tightTarget, LIQUIDITY, false);
    expect(expectedNet).not.toBeNull();
    expect(step.amountOut).toBe(expectedOut);
    if (expectedNet !== null) {
      expect(step.feeAmount).toBe(
        (expectedNet * 3_000n + (CLMM_FEE_DENOMINATOR - 3_000n) - 1n) /
          (CLMM_FEE_DENOMINATOR - 3_000n),
      );
    }
  });

  it("preserves monotonicity and fails closed on invalid CLMM states", () => {
    let prevOut = 0n;
    for (const amountIn of [10_000n, 100_000n, 1_000_000n, 10_000_000n]) {
      const s = quoteClmmSingleStep({
        amountIn,
        sqrtPriceX64: ONE_Q64,
        sqrtPriceTargetX64: (ONE_Q64 * 80n) / 100n,
        liquidity: LIQUIDITY,
        feeRate: 2_500n,
        aToB: true,
        slippageBps: 50n,
      });
      expect(s).not.toBeNull();
      if (!s) return;
      expect(s.amountOut).toBeGreaterThan(prevOut);
      prevOut = s.amountOut;
    }

    expect(sqrtPriceToNext(MIN_SQRT_PRICE_X64 - 1n, LIQUIDITY, 100n, true)).toBeNull();
    expect(sqrtPriceToNext(MAX_SQRT_PRICE_X64 + 1n, LIQUIDITY, 100n, false)).toBeNull();
    expect(sqrtPriceToNext(ONE_Q64, 0n, 100n, true)).toBeNull();
    expect(
      quoteClmmSingleStep({
        amountIn: 100_000n,
        sqrtPriceX64: ONE_Q64,
        sqrtPriceTargetX64: ONE_Q64 + 100n, // wrong direction for aToB
        liquidity: LIQUIDITY,
        feeRate: 3_000n,
        aToB: true,
        slippageBps: 50n,
      }),
    ).toBeNull();
    expect(
      quoteClmmSingleStep({
        amountIn: 100_000n,
        sqrtPriceX64: ONE_Q64,
        sqrtPriceTargetX64: ONE_Q64 - 100n,
        liquidity: LIQUIDITY,
        feeRate: 3_000n,
        aToB: true,
        slippageBps: 50n,
        paused: true,
      }),
    ).toBeNull();
  });
});

describe("DLMM discrete bin math", () => {
  it("computes exact Q64.64 bin prices that increase strictly with binId", () => {
    const pNeg = binPriceQ64(-10, 25n);
    const pZero = binPriceQ64(0, 25n);
    const pPos = binPriceQ64(10, 25n);
    expect(pZero).toBe(1n << 64n);
    expect(pNeg && pZero && pPos && pNeg < pZero && pZero < pPos).toBe(true);
    // Symmetry: p(id) * p(-id) ≈ 2^128
    if (pNeg && pPos) {
      const prod = (pNeg * pPos) >> 64n;
      const diff = prod > 1n << 64n ? prod - (1n << 64n) : (1n << 64n) - prod;
      expect(diff).toBeLessThan(10_000n);
    }
    expect(binPriceQ64(0, 0n)).toBeNull();
    expect(binPriceQ64(500_000, 10n)).toBeNull();
  });

  it("crosses multiple bins conservatively for X->Y and Y->X and fails closed when shallow", () => {
    const bins = [
      { binId: 0, amountX: 500_000n, amountY: 500_000n },
      { binId: -1, amountX: 0n, amountY: 1_000_000n },
      { binId: -2, amountX: 0n, amountY: 2_000_000n },
    ];
    const q = quoteDlmmBins({
      amountIn: 1_200_000n,
      binStep: 25n,
      feeRate: 2_500_000n, // 25 bps in 1e9 precision
      swapForY: true,
      bins,
      slippageBps: 50n,
    });
    expect(q).not.toBeNull();
    if (!q) return;
    expect(q.binsCrossed).toBe(2);
    expect(q.amountOut).toBeGreaterThan(1_100_000n);
    expect(q.amountOut).toBeLessThan(1_200_000n);
    expect(q.feeAmount).toBeGreaterThanOrEqual((1_200_000n * 2_500_000n) / DLMM_FEE_PRECISION);

    // Reverse direction Y -> X
    const revBins = [
      { binId: 0, amountX: 300_000n, amountY: 0n },
      { binId: 1, amountX: 800_000n, amountY: 0n },
    ];
    const rev = quoteDlmmBins({
      amountIn: 600_000n,
      binStep: 20n,
      feeRate: 2_000_000n,
      swapForY: false,
      bins: revBins,
      slippageBps: 25n,
    });
    expect(rev).not.toBeNull();
    expect(rev?.binsCrossed).toBe(2);

    // Fail closed cases
    expect(
      quoteDlmmBins({
        amountIn: 10_000_000n, // exceeds all bins
        binStep: 25n,
        feeRate: 2_500_000n,
        swapForY: true,
        bins,
        slippageBps: 50n,
      }),
    ).toBeNull();
    expect(
      quoteDlmmBins({
        amountIn: 100_000n,
        binStep: 25n,
        feeRate: DLMM_MAX_FEE_RATE + 1n,
        swapForY: true,
        bins,
        slippageBps: 50n,
      }),
    ).toBeNull();
    expect(
      quoteDlmmBins({
        amountIn: 100_000n,
        binStep: 25n,
        feeRate: 2_500_000n,
        swapForY: true,
        bins,
        slippageBps: 50n,
        paused: true,
      }),
    ).toBeNull();
  });
});

describe("StableSwap Newton-Raphson invariant & quote math", () => {
  it("converges cleanly on balanced & imbalanced pools and preserves D' >= D", () => {
    const dBal = computeInvariantD(100n, 1_000_000_000n, 1_000_000_000n);
    expect(dBal).toBe(2_000_000_000n);

    const yCheck = computeReserveY(100n, 1_100_000_000n, 2_000_000_000n);
    expect(yCheck).not.toBeNull();
    expect(yCheck && yCheck < 1_000_000_000n && yCheck > 899_000_000n).toBe(true);

    const lowAmp = quoteStableSwap({
      amountIn: 100_000_000n,
      reserveIn: 1_000_000_000n,
      reserveOut: 1_000_000_000n,
      amp: 5n,
      feeNumerator: 4n,
      feeDenominator: 10_000n,
      slippageBps: 20n,
    });
    const highAmp = quoteStableSwap({
      amountIn: 100_000_000n,
      reserveIn: 1_000_000_000n,
      reserveOut: 1_000_000_000n,
      amp: 500n,
      feeNumerator: 4n,
      feeDenominator: 10_000n,
      slippageBps: 20n,
    });
    expect(lowAmp && highAmp && highAmp.amountOut > lowAmp.amountOut).toBe(true);
    if (highAmp) {
      // Near peg with A=500 and 4 bps fee, output should be very close to 99.96M
      expect(highAmp.amountOut).toBeGreaterThan(99_900_000n);
      expect(highAmp.amountOut).toBeLessThan(100_000_000n);
      const dAfter = computeInvariantD(500n, 1_100_000_000n, 1_000_000_000n - highAmp.amountOut);
      expect(dAfter !== null && dAfter >= 2_000_000_000n).toBe(true);
    }
  });

  it("supports u128 width and fails closed on paused, zero reserves, or zero amp", () => {
    const wide = quoteStableSwap({
      amountIn: 5_000_000_000n,
      reserveIn: 10n ** 21n,
      reserveOut: 10n ** 21n,
      amp: 200n,
      feeNumerator: 1n,
      feeDenominator: 10_000n,
      slippageBps: 10n,
      width: "u128",
    });
    expect(wide).not.toBeNull();
    expect(computeInvariantD(0n, 1_000n, 1_000n)).toBeNull();
    expect(computeInvariantD(100n, 0n, 1_000n)).toBeNull();
    expect(
      quoteStableSwap({
        amountIn: 1_000n,
        reserveIn: 1_000_000n,
        reserveOut: 1_000_000n,
        amp: 100n,
        feeNumerator: 4n,
        feeDenominator: 10_000n,
        slippageBps: 10n,
        paused: true,
      }),
    ).toBeNull();
  });
});

describe("Level-2 CLOB orderbook math", () => {
  it("fills multiple bid and ask levels, skips expired orders, and applies conservative fees", () => {
    const bids = [
      { priceE18: 205n * ORDERBOOK_PRICE_SCALE, baseSize: 100n, lastValidSlot: 50n }, // expired
      { priceE18: 200n * ORDERBOOK_PRICE_SCALE, baseSize: 100n, lastValidSlot: 500n },
      { priceE18: 198n * ORDERBOOK_PRICE_SCALE, baseSize: 200n },
    ];
    const sell = quoteOrderbookLevels({
      amountIn: 150n,
      baseIn: true,
      levels: bids,
      slippageBps: 50n,
      takerFeeBps: 5n,
      currentSlot: 100n,
    });
    expect(sell).not.toBeNull();
    if (!sell) return;
    // Gross = 100 * 200 + 50 * 198 = 29_900; ceil(29_900 * 5 / 10_000) = 15
    expect(sell.levelsFilled).toBe(2);
    expect(sell.feeAmount).toBe(15n);
    expect(sell.amountOut).toBe(29_885n);
    expect(sell.minOut).toBe((29_885n * 9_950n) / 10_000n);

    const asks = [
      { priceE18: 200n * ORDERBOOK_PRICE_SCALE, baseSize: 100n },
      { priceE18: 205n * ORDERBOOK_PRICE_SCALE, baseSize: 200n },
    ];
    const buy = quoteOrderbookLevels({
      amountIn: 30_250n,
      baseIn: false,
      levels: asks,
      slippageBps: 0n,
    });
    expect(buy).not.toBeNull();
    // 100 base @ 200 = 20_000 quote, remaining 10_250 buys 50 base @ 205 -> 150 base
    expect(buy?.amountOut).toBe(150n);
    expect(buy?.levelsFilled).toBe(2);
  });

  it("fails closed on paused, empty, unsorted, or shallow books", () => {
    const bids = [{ priceE18: 100n * ORDERBOOK_PRICE_SCALE, baseSize: 50n }];
    expect(
      quoteOrderbookLevels({ amountIn: 100n, baseIn: true, levels: bids, slippageBps: 0n }),
    ).toBeNull();
    expect(
      quoteOrderbookLevels({
        amountIn: 10n,
        baseIn: true,
        levels: bids,
        slippageBps: 0n,
        paused: true,
      }),
    ).toBeNull();
    expect(
      quoteOrderbookLevels({
        amountIn: 10n,
        baseIn: true,
        levels: [
          { priceE18: 90n * ORDERBOOK_PRICE_SCALE, baseSize: 50n },
          { priceE18: 100n * ORDERBOOK_PRICE_SCALE, baseSize: 50n }, // unsorted bids
        ],
        slippageBps: 0n,
      }),
    ).toBeNull();
  });
});
