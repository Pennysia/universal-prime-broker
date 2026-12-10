/**
 * Replays one row of each wallet behind decision 0006 through the job's own path (the leg
 * pricer over priceFill, then rowFor), deterministically. The amounts, prices and reserves are
 * the ones the keyless reports of 2026-12-11 showed; the candles and pools are constructed by
 * hand from them (CoinGecko data is never captured, decision 0004), and the mints and pool
 * addresses are stand-ins. No network call.
 *
 * - Egef5b6F…Qp33 sold 3,119,130.88 of a token minutes after launch for 0.037438 SOL through a
 *   pool holding $81, while the price fell from 1.45e-8 to 1.0e-8 SOL in two minutes.
 * - FHpcNSe6…wCT "sold" 754,000 lamports for 0.13 USDC (an arbitrage's profit) at 58.81.
 */
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CandleQuery, CandleSeries, CgResult } from "@upb/coingecko/types";
import { priceE18, unixMs } from "@upb/core/model/amount";
import type { FillRow } from "@upb/core/model/report";
import {
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  plausibleLimit,
} from "@upb/core/report-math";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createLegPricer, type ReportCoinGecko } from "./price";
import { rowFor } from "./rows";
import type { ScreenedSwap } from "./screen";
import { addressOf, mintOf, SOL, USDC } from "./testing";
import { fakeCoinGecko, midKey } from "./testing-cg";
import { AT, screenedSwap } from "./testing-rows";
import { fillOf } from "./view";

const TOKEN = mintOf(211);
const TOKEN_POOL = addressOf(212);
const SOL_USDC = addressOf(213);
const MIN = 60_000;

/** The launch's pool: minute candles falling from 1.45e-8 to 1.0e-8 SOL before the fill. */
function collapse(query: CandleQuery, now: number): CgResult<CandleSeries> {
  const minute = (at: number, high: number, low: number, close: number) => ({
    start: unixMs(at),
    open: priceE18(BigInt(Math.round(high * 1e18))),
    high: priceE18(BigInt(Math.round(high * 1e18))),
    low: priceE18(BigInt(Math.round(low * 1e18))),
    close: priceE18(BigInt(Math.round(close * 1e18))),
  });
  const last = Math.floor(AT / MIN) * MIN - MIN; // the last candle closed before the fill
  return {
    ok: true,
    value: {
      query,
      base: query.token,
      quote: SOL,
      candles: [
        minute(last - 2 * MIN, 1.6e-8, 1.4e-8, 1.45e-8),
        minute(last - MIN, 1.45e-8, 1.2e-8, 1.25e-8),
        minute(last, 1.25e-8, 1.0e-8, 1.04e-8),
      ],
      fetchedAt: unixMs(now),
    },
  };
}

function setup(tokenReserve: string) {
  const clock = fixedClock(AT + 3_600_000);
  const fake = fakeCoinGecko({
    clock,
    pools: {
      [TOKEN]: [
        { address: TOKEN_POOL, dex: "pumpswap", base: TOKEN, quote: SOL, reserveUsd: tokenReserve },
      ],
      [SOL]: [
        { address: SOL_USDC, dex: "raydium", base: SOL, quote: USDC, reserveUsd: "25000000" },
      ],
      [USDC]: [
        { address: SOL_USDC, dex: "raydium", base: SOL, quote: USDC, reserveUsd: "25000000" },
      ],
    },
    mids: {
      [midKey(TOKEN_POOL, "usd", SOL)]: 58.81,
      [midKey(SOL_USDC, "token", SOL)]: 58.81,
      [midKey(SOL_USDC, "usd", USDC)]: 1,
    },
  });
  const coingecko: ReportCoinGecko = {
    tokenPools: fake.tokenPools,
    candles: async (query, priority) =>
      query.pool === TOKEN_POOL && query.currency === "token"
        ? collapse(query, clock.now())
        : fake.candles(query, priority),
  };
  const pricer = createLegPricer({ coingecko, profile: PLAN_PROFILES.keyless, clock });
  const replay = async (s: ScreenedSwap): Promise<FillRow> => {
    const outcome = await pricer.price(fillOf(s), []);
    if (outcome.kind !== "priced") throw new Error(`not priced: ${outcome.kind}`);
    const r = outcome.result;
    return rowFor(
      s,
      r.reference === null
        ? { reference: null, unpricedReason: r.unpricedReason }
        : { reference: r.reference, unpricedReason: null, ownTradeInWindow: r.ownTradeInWindow },
      [],
    );
  };
  return { replay, fake };
}

/** A pump.fun token has 6 decimals; the stand-in builder gives other mints 5. */
function launchSwap(): ScreenedSwap {
  const s = screenedSwap(1, TOKEN, 3_119_130_880_000n, SOL, 37_438_000n);
  return {
    ...s,
    found: { ...s.found, candidates: [TOKEN_POOL] },
    sell: { ...s.sell, decimals: 6 },
  };
}

/**
 * Never a |vsMarket| above the caps: a printed gap has a band within the cap and a gap within
 * plausibleLimit; a thin reference (no band) only the 25% floor.
 */
function withinCaps(row: FillRow): boolean {
  const vs = row.cost.vsMarketCentiBps;
  const band = row.reference?.bandCentiBps ?? null;
  if (vs === null) return true;
  const gap = vs < 0n ? -vs : vs;
  return (band === null || band <= MAX_BAND_CENTI_BPS) && gap <= plausibleLimit(band);
}

describe("replay of the 2026-12-11 wallets (decision 0006)", () => {
  it("the $81 launch pool: thin_pool, no number, the pool's candles never fetched", async () => {
    const { replay, fake } = setup("81.23");
    const row = await replay(launchSwap());
    expect(row.unpricedReason).toBe("thin_pool");
    expect(row.reference).toBeNull();
    expect(row.cost.vsMarketCentiBps).toBeNull();
    expect(withinCaps(row)).toBe(true);
    expect(fake.candleCalls.some((q) => q.pool === TOKEN_POOL)).toBe(false);
  });

  it("the same row had the pool passed the minimum: volatile, band kept, no number", async () => {
    const { replay } = setup("12000");
    const row = await replay(launchSwap());
    expect(row.unpricedReason).toBe("volatile");
    // (1.45e-8 − 1.0e-8) / (2 × 1.04e-8) ≈ 21.6 %, far above the 10 % cap.
    expect(row.reference?.bandCentiBps).toBeGreaterThan(MAX_BAND_CENTI_BPS);
    expect(row.reference?.price.value.value).toBe(10_400_000_000n);
    expect(row.cost.vsMarketCentiBps).toBeNull();
    expect(row.cost.class).toBeNull();
    expect(withinCaps(row)).toBe(true);
  });

  it("the arbitrage scrap: 754,000 lamports for 0.13 USDC is dust, never a −193 %", async () => {
    const { replay } = setup("81.23");
    const row = await replay(screenedSwap(2, SOL, 754_000n, USDC, 130_000n));
    expect(row.reference?.evidence.pools).toEqual([SOL_USDC]);
    expect(row.unpricedReason).toBe("dust");
    expect(row.cost.vsMarketCentiBps).toBeNull();
    expect(withinCaps(row)).toBe(true);
  });

  it("the same arbitrage at 100× the size: not_comparable, never an improvement", async () => {
    const { replay } = setup("81.23");
    const row = await replay(screenedSwap(3, SOL, 75_400_000n, USDC, 13_000_000n));
    expect(row.unpricedReason).toBe("not_comparable");
    expect(row.cost.class).toBeNull();
    expect(row.cost.costUsd).toBeNull();
    expect(withinCaps(row)).toBe(true);
  });

  it("a plain SOL→USDC swap at the market is still priced", async () => {
    const { replay } = setup("81.23");
    const row = await replay(screenedSwap(4, SOL, 1_000_000_000n, USDC, 58_700_000n));
    expect(row.unpricedReason).toBeNull();
    expect(row.cost.class).not.toBeNull();
    const vs = row.cost.vsMarketCentiBps ?? 0n;
    expect(vs < IMPLAUSIBLE_FLOOR_CENTI_BPS).toBe(true);
    expect(withinCaps(row)).toBe(true);
  });
});
