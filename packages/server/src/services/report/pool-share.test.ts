import type { CandleSeries } from "@upb/coingecko/types";
import { centiBps, priceE18, raw, unixMs } from "@upb/core/model/amount";
import type { FillReference } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import {
  candleVolumeForReference,
  computePoolVolumeSharePct,
  OVERSIZED_POOL_SHARE_PCT,
  poolShareForFill,
  tradeVolumeUsdFromLeg,
} from "./pool-share";
import { addressOf, SOL, USDC } from "./testing";

const E18 = 10n ** 18n;
const POOL_PAIR = addressOf(41);
const POOL_BUY = addressOf(42);
const CANDLE_AT = unixMs(1_765_400_000_000);

function makeSeries(
  pool: string,
  currency: "usd" | "token",
  volume: number | null | undefined,
  start = CANDLE_AT,
): CandleSeries {
  return {
    query: {
      pool,
      timeframe: "minute",
      currency,
      token: USDC,
      beforeMs: unixMs(start + 120_000),
      limit: 10,
    },
    base: USDC,
    quote: currency === "usd" ? "usd" : SOL,
    candles: [
      {
        start,
        open: priceE18(E18),
        high: priceE18(E18),
        low: priceE18(E18),
        close: priceE18(E18),
        ...(volume === undefined ? {} : { volume }),
      },
    ],
    fetchedAt: unixMs(start + 180_000),
  };
}

function pairReference(derivedUsd = false): FillReference {
  return {
    price: {
      value: { value: priceE18(150n * E18), base: SOL, quote: USDC },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: CANDLE_AT,
      fetchedAt: unixMs(CANDLE_AT + 180_000),
    },
    ageUpperS: 60,
    bandCentiBps: centiBps(1_000n),
    evidence: {
      method: "pair_1m",
      pools: [POOL_PAIR],
      tokenParam: [SOL],
      timeframe: "minute",
      lastCandleStart: CANDLE_AT,
      window: { from: unixMs(CANDLE_AT - 180_000), to: unixMs(CANDLE_AT + 60_000) },
      distinctPrices: 3,
      steppedBackFrom: null,
    },
    buyUsd: {
      value: { value: priceE18(E18), base: USDC, quote: "usd" },
      source: {
        id: "geckoterminal",
        endpoint: derivedUsd
          ? "GT pool OHLCV minute, derived from the sold token"
          : "GT pool OHLCV minute",
      },
      observedAt: CANDLE_AT,
      fetchedAt: unixMs(CANDLE_AT + 180_000),
    },
  };
}

describe("computePoolVolumeSharePct", () => {
  it("computes rounded positive participation percentages", () => {
    expect(OVERSIZED_POOL_SHARE_PCT).toBe(10);
    expect(computePoolVolumeSharePct(150, 1_000)).toBe(15);
    expect(computePoolVolumeSharePct(125.5, 1_000)).toBe(12.55);
    expect(computePoolVolumeSharePct(0.01, 100_000)).toBe(0.01);
    expect(computePoolVolumeSharePct(1_500, 1_000)).toBe(150);
  });

  it("fails closed to null on missing, non-positive, non-finite, or mismatched units", () => {
    expect(computePoolVolumeSharePct(null, 1_000)).toBeNull();
    expect(computePoolVolumeSharePct(undefined, 1_000)).toBeNull();
    expect(computePoolVolumeSharePct(150, null)).toBeNull();
    expect(computePoolVolumeSharePct(150, undefined)).toBeNull();
    expect(computePoolVolumeSharePct(150, 0)).toBeNull();
    expect(computePoolVolumeSharePct(150, -50)).toBeNull();
    expect(computePoolVolumeSharePct(0, 1_000)).toBeNull();
    expect(computePoolVolumeSharePct(-10, 1_000)).toBeNull();
    expect(computePoolVolumeSharePct(Number.NaN, 1_000)).toBeNull();
    expect(computePoolVolumeSharePct(150, Number.POSITIVE_INFINITY)).toBeNull();
    expect(computePoolVolumeSharePct(150, 1_000, { candleCurrency: "token" })).toBeNull();
  });
});

describe("poolShareForFill", () => {
  const buy = { mint: USDC, raw: raw(150_000_000n), decimals: 6 };

  it("derives exact USD notional and matches USD OHLCV candle volume for pair_1m", () => {
    const ref = pairReference(false);
    expect(tradeVolumeUsdFromLeg(buy, ref.buyUsd)).toBe(150);
    const share = poolShareForFill([makeSeries(POOL_PAIR, "usd", 1_200)], buy, ref);
    expect(share).toBe(12.5);
  });

  it("fails closed to null when only token-currency candles exist or volume is 0/null", () => {
    const ref = pairReference(false);
    expect(poolShareForFill([makeSeries(POOL_PAIR, "token", 1_200)], buy, ref)).toBeNull();
    expect(poolShareForFill([makeSeries(POOL_PAIR, "usd", 0)], buy, ref)).toBeNull();
    expect(poolShareForFill([makeSeries(POOL_PAIR, "usd", null)], buy, ref)).toBeNull();
    expect(poolShareForFill([makeSeries(POOL_PAIR, "usd", undefined)], buy, ref)).toBeNull();
  });

  it("fails closed when buyUsd was derived from a different pool or method is prior_trade", () => {
    const derived = pairReference(true);
    expect(candleVolumeForReference([makeSeries(POOL_PAIR, "usd", 1_200)], derived)).toBeNull();
    const prior: FillReference = {
      ...pairReference(false),
      evidence: { ...pairReference(false).evidence, method: "prior_trade", timeframe: "trade" },
    };
    expect(poolShareForFill([makeSeries(POOL_PAIR, "usd", 1_200)], buy, prior)).toBeNull();
  });

  it("uses the bottleneck positive USD volume for two-pool usd_1m references", () => {
    const ref: FillReference = {
      ...pairReference(false),
      evidence: {
        ...pairReference(false).evidence,
        method: "usd_1m",
        pools: [POOL_PAIR, POOL_BUY],
        tokenParam: [SOL, USDC],
      },
    };
    const series = [makeSeries(POOL_PAIR, "usd", 5_000), makeSeries(POOL_BUY, "usd", 1_000)];
    expect(poolShareForFill(series, buy, ref)).toBe(15);
  });
});
