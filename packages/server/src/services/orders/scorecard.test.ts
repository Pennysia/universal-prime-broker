import type { CandleSeries, CgResult } from "@upb/coingecko/types";
import { centiBps, priceE18, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { FillRow } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  attachReceiptPoolShare,
  computePoolVolumeSharePct,
  computeQuotedVsLandedBps,
  createScorecardCache,
  resolveReceiptPoolVolumeSharePct,
  SCORECARD_TTL_MS,
} from "./scorecard";
import { SOL, USDC } from "./testing";

const E18 = 10n ** 18n;
const NOW = unixMs(1_765_400_180_000);
const CANDLE_AT = unixMs(1_765_400_000_000);
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";

function sampleRow(overrides: Partial<FillRow> = {}): FillRow {
  return {
    signature: "5".repeat(64),
    slot: 380_000_000n,
    blockTime: unixMs(CANDLE_AT + 64_000),
    wallet: wallet("11111111111111111111111111111111"),
    via: "upb",
    sell: { mint: SOL, raw: raw(1_000_000_000n), decimals: 9, program: "spl-token", symbol: "SOL" },
    buy: {
      mint: USDC,
      raw: raw(150_000_000n),
      decimals: 6,
      program: "spl-token",
      symbol: "USDC",
    },
    venue: { programs: [POOL], label: "Jupiter" },
    stages: {
      quoteMarket: null,
      quoted: raw(149_500_000n),
      builtMin: raw(148_000_000n),
      simulated: raw(149_800_000n),
      landed: raw(150_000_000n),
    },
    fees: [],
    landedNet: raw(150_000_000n),
    reference: {
      price: {
        value: { value: priceE18(150n * E18), base: SOL, quote: USDC },
        source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
        observedAt: CANDLE_AT,
        fetchedAt: NOW,
      },
      ageUpperS: 64,
      bandCentiBps: centiBps(1_000n),
      evidence: {
        method: "pair_1m",
        pools: [POOL],
        tokenParam: [SOL],
        timeframe: "minute",
        lastCandleStart: CANDLE_AT,
        window: { from: unixMs(CANDLE_AT - 180_000), to: unixMs(CANDLE_AT + 64_000) },
        distinctPrices: 3,
        steppedBackFrom: null,
      },
      buyUsd: {
        value: { value: priceE18(E18), base: USDC, quote: "usd" },
        source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
        observedAt: CANDLE_AT,
        fetchedAt: NOW,
      },
    },
    unpricedReason: null,
    cost: {
      marketOut: raw(150_000_000n),
      vsMarketCentiBps: centiBps(0n),
      costUsd: null,
      feesUsd: null,
      lowerBoundCentiBps: null,
      class: "noise",
    },
    flags: [],
    ...overrides,
  };
}

describe("order execution scorecard helpers", () => {
  it("computes exact-bigint Quoted vs. Landed bps and fails closed on missing/zero quote", () => {
    expect(computeQuotedVsLandedBps(100_000n, 100_500n)).toBe(50n);
    expect(computeQuotedVsLandedBps(100_000n, 99_750n)).toBe(-25n);
    expect(computeQuotedVsLandedBps(100_000n, 100_000n)).toBe(0n);
    expect(computeQuotedVsLandedBps(null, 100_000n)).toBeNull();
    expect(computeQuotedVsLandedBps(0n, 100_000n)).toBeNull();
    expect(computeQuotedVsLandedBps(100_000n, -1n)).toBeNull();
  });

  it("computes Pool Volume Participation % and fails closed on invalid inputs", () => {
    expect(computePoolVolumeSharePct(150, 1_500)).toBe(10);
    expect(computePoolVolumeSharePct(150, null)).toBeNull();
    expect(computePoolVolumeSharePct(150, 0)).toBeNull();
    expect(computePoolVolumeSharePct(150, 1_500, { candleCurrency: "token" })).toBeNull();
  });

  it("resolves poolVolumeSharePct from the matched USD OHLCV candle and fails closed on errors", async () => {
    const cg = {
      candles: async (
        query: Parameters<typeof resolveReceiptPoolVolumeSharePct>[0] extends {
          candles: (q: infer Q, p: never) => unknown;
        }
          ? Q
          : never,
      ): Promise<CgResult<CandleSeries>> => ({
        ok: true,
        value: {
          query,
          base: USDC,
          quote: "usd",
          candles: [
            {
              start: CANDLE_AT,
              open: priceE18(E18),
              high: priceE18(E18),
              low: priceE18(E18),
              close: priceE18(E18),
              volume: 1_000,
            },
          ],
          fetchedAt: NOW,
        },
      }),
    };
    const share = await resolveReceiptPoolVolumeSharePct(cg, sampleRow(), NOW);
    expect(share).toBe(15);

    const broken = {
      candles: async (): Promise<CgResult<CandleSeries>> => {
        throw new Error("boom");
      },
    };
    expect(await resolveReceiptPoolVolumeSharePct(broken, sampleRow(), NOW)).toBeNull();
  });

  it("evicts cached scorecard pool shares within 24 h from CoinGecko fetchedAt (Rule 13)", () => {
    const clock = fixedClock(NOW);
    const cache = createScorecardCache(clock);
    const fetchedEarlier = unixMs(NOW - 1_000);
    cache.set("ord_1", 12.5, fetchedEarlier);
    expect(cache.get("ord_1")).toBe(12.5);
    clock.advance(SCORECARD_TTL_MS - 1_000);
    expect(cache.get("ord_1")).toBeUndefined();
    expect(cache.size()).toBe(0);
  });

  it("attaches poolVolumeSharePct onto OrderView without mutating the source order", () => {
    const row = sampleRow();
    const view = {
      orderId: "ord_1",
      state: "landed" as const,
      taker: row.wallet,
      provider: "jupiter" as const,
      offerId: "offer_1",
      terms: {
        sell: { mint: SOL, raw: row.sell.raw },
        minOut: { mint: USDC, raw: raw(148_000_000n) },
        expectedOut: { mint: USDC, raw: raw(149_800_000n) },
        fees: [],
      },
      checks: [],
      signature: row.signature,
      failure: null,
      createdAt: NOW,
      submittedAt: NOW,
      settledAt: NOW,
      expiresAt: NOW,
      receipt: { orderId: "ord_1", row },
    };
    const enriched = attachReceiptPoolShare(view, 14.2);
    expect(enriched.receipt?.row.poolVolumeSharePct).toBe(14.2);
    expect(view.receipt.row.poolVolumeSharePct).toBeUndefined();
  });
});
