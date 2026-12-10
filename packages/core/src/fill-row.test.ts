import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { accountRent, baseFee, SOL_MINT, thirdPartyFee, tipFee } from "./fees";
import { buildFillRow, type OrderStages, type ParsedSwap, type PricedFill } from "./fill-row";
import {
  type CentiBps,
  lamports,
  type Mint,
  mint,
  type Price,
  type PriceE18,
  type Raw,
  raw,
  type UnixMs,
  unixMs,
  wallet,
} from "./model/amount";
import type { PriceLookup } from "./model/fees";
import type { Observed } from "./model/observed";
import type { FillReference } from "./model/report";

const E18 = 10n ** 18n;
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const BLOCK = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));
const CANDLE = (BLOCK - 75_000) as UnixMs;

function observed(value: bigint, base: Mint, quote: Price["quote"], at = CANDLE): Observed<Price> {
  return {
    value: { value: value as PriceE18, base, quote },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: at,
    fetchedAt: BLOCK,
  };
}

function swap(landed: bigint, fees = [baseFee(1)]): ParsedSwap {
  return {
    signature: "5ig",
    slot: 300_000_000n,
    blockTime: BLOCK,
    wallet: wallet("11111111111111111111111111111112"),
    sell: {
      mint: SOL_MINT,
      raw: raw("1000000000"),
      decimals: 9,
      program: "spl-token",
      symbol: "SOL",
    },
    buy: { mint: USDC, raw: raw(landed), decimals: 6, program: "spl-token", symbol: "USDC" },
    venue: { programs: ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"], label: "Jupiter" },
    fees,
    anomalous: false,
  };
}

function reference(band: bigint | null): FillReference {
  return {
    price: observed(150n * E18, SOL_MINT, USDC), // 150 USDC per SOL
    ageUpperS: 75,
    bandCentiBps: band as CentiBps | null,
    evidence: {
      method: "pair_1m",
      pools: ["pool"],
      tokenParam: [SOL_MINT],
      timeframe: "minute",
      lastCandleStart: CANDLE,
      window: { from: (BLOCK - 180_000) as UnixMs, to: BLOCK },
      distinctPrices: 4,
      steppedBackFrom: null,
    },
    buyUsd: observed(E18, USDC, "usd"),
  };
}

const priced = (band: bigint | null = 1_000n): PricedFill => ({
  reference: reference(band),
  unpricedReason: null,
  ownTradeInWindow: false,
});

const stages = (builtMin: bigint, simulated: bigint): OrderStages => ({
  quoteMarket: observed(150n * E18, SOL_MINT, USDC, BLOCK),
  quoted: 149_000_000n as Raw,
  builtMin: builtMin as Raw,
  simulated: simulated as Raw,
});

describe("buildFillRow", () => {
  it("builds an external row: gross stages, landedNet via netOut, fees apart", () => {
    const row = buildFillRow(swap(148_500_000n), priced(), null);
    expect(row.via).toBe("external");
    expect(row.stages).toEqual({
      quoteMarket: null,
      quoted: null,
      builtMin: null,
      simulated: null,
      landed: 148_500_000n,
    });
    // 5,000 lamports at the reference's 150 USDC/SOL = 750 raw USDC
    expect(row.landedNet).toBe(148_499_250n);
    expect(row.cost.vsMarketCentiBps).toBe(10_000n);
    expect(row.cost.costUsd).toBe(1_500_000_000_000_000_000n);
    expect(row.cost.feesUsd).toBe(750_000_000_000_000n);
    expect(row.cost.class).toBe("cost");
    expect(row.unpricedReason).toBeNull();
    expect(row.flags).toEqual([]);
  });

  it("rounds feesUsd up", () => {
    const ref = { ...reference(1_000n), buyUsd: observed(E18 - 1n, USDC, "usd") };
    const row = buildFillRow(swap(148_500_000n), { ...priced(), reference: ref }, null);
    // 750 raw USDC × $0.999999999999999999 = $0.00074999999999999925 → up
    expect(row.cost.feesUsd).toBe(750_000_000_000_000n);
  });

  it("builds a upb row with every ladder stage", () => {
    const row = buildFillRow(swap(148_600_000n), priced(), stages(148_000_000n, 148_700_000n));
    expect(row.via).toBe("upb");
    expect(row.stages.builtMin).toBe(148_000_000n);
    expect(row.stages.simulated).toBe(148_700_000n);
    expect(row.stages.landed).toBe(148_600_000n);
  });

  it("refuses stages that break the guard's invariants", () => {
    expect(() =>
      buildFillRow(swap(148_600_000n), priced(), stages(149_000_000n, 148_700_000n)),
    ).toThrow(/simulated/);
    expect(() =>
      buildFillRow(swap(147_000_000n), priced(), stages(148_000_000n, 148_700_000n)),
    ).toThrow(/failure/);
  });

  it("gives the receipt and the report row identically from the same input", () => {
    const input = [swap(148_600_000n), priced(), stages(148_000_000n, 148_700_000n)] as const;
    expect(buildFillRow(...input)).toEqual(buildFillRow(...input));
  });

  it("leaves landedNet null when a fee cannot be converted, unless given the price", () => {
    const bonkFee = thirdPartyFee({ mint: BONK, raw: raw("100000") }, "taker");
    const row = buildFillRow(swap(148_500_000n, [bonkFee]), priced(), null);
    expect(row.landedNet).toBeNull();
    expect(row.cost.feesUsd).toBeNull();
    expect(row.cost.costUsd).toBe(1_500_000_000_000_000_000n); // execution cost unaffected
  });

  it("converts SOL fees through buyUsd and extra SOL/USD when neither leg is SOL", () => {
    // 100 USDC → 5,000,000 BONK at 50,000 BONK per USDC, BONK at $0.00002
    const usdcToBonk: ParsedSwap = {
      ...swap(0n),
      sell: {
        mint: USDC,
        raw: raw(100_000_000n),
        decimals: 6,
        program: "spl-token",
        symbol: "USDC",
      },
      buy: {
        mint: BONK,
        raw: raw(500_000_000_000n),
        decimals: 5,
        program: "spl-token",
        symbol: "BONK",
      },
    };
    const bonkRef: FillReference = {
      ...reference(1_000n),
      price: observed(50_000n * E18, USDC, BONK),
      buyUsd: observed(20n * 10n ** 12n, BONK, "usd"),
    };
    const solUsd = observed(150n * E18, SOL_MINT, "usd", BLOCK);
    const extra: PriceLookup = (base, quote) =>
      base === SOL_MINT && quote === "usd" ? solUsd : null;
    const row = buildFillRow(usdcToBonk, { ...priced(), reference: bonkRef }, null, extra);
    // 5,000 lamports = $0.00075 = 37.5 BONK = 3,750,000 raw
    expect(row.landedNet).toBe(500_000_000_000n - 3_750_000n);
    expect(row.cost.feesUsd).toBe(750_000_000_000_000n);
    // SOL/USD alone cannot price the fee without the reference's buyUsd
    const noBuyUsd = buildFillRow(
      usdcToBonk,
      { ...priced(), reference: { ...bonkRef, buyUsd: null } },
      null,
      extra,
    );
    expect(noBuyUsd.landedNet).toBeNull();
  });

  it("marks a thin pool, keeps its cost, and carries flags", () => {
    const row = buildFillRow(
      { ...swap(148_500_000n), anomalous: true },
      { ...priced(null), ownTradeInWindow: true },
      null,
    );
    expect(row.unpricedReason).toBe("thin_pool");
    expect(row.cost.vsMarketCentiBps).toBe(10_000n);
    expect(row.cost.class).toBeNull();
    expect(row.flags).toEqual(["anomalous", "own_trade_in_window"]);
  });

  it("judges a thin reference for dust and against the 25% floor before thin_pool", () => {
    // 1 SOL at 150 USDC, no band: 438 USDC landed is −192%, beyond the floor.
    const arb = buildFillRow(swap(438_000_000n), priced(null), null);
    expect(arb.unpricedReason).toBe("not_comparable");
    expect(arb.cost.vsMarketCentiBps).toBeNull();
    expect(arb.cost.costUsd).toBeNull();
    expect(arb.reference?.bandCentiBps).toBeNull();
    // 0.000754 SOL is $0.1131 at the reference: dust, however close to the market.
    const base = swap(113_000n);
    const scrap = buildFillRow(
      { ...base, sell: { ...base.sell, raw: raw(754_000n) } },
      priced(null),
      null,
    );
    expect(scrap.unpricedReason).toBe("dust");
    expect(scrap.cost.vsMarketCentiBps).toBeNull();
    // −25% exactly is within the floor: still thin_pool, cost shown.
    const edge = buildFillRow(swap(187_500_000n), priced(null), null);
    expect(edge.unpricedReason).toBe("thin_pool");
    expect(edge.cost.vsMarketCentiBps).toBe(-250_000n);
  });

  it("prices a band of exactly 10%, and leaves a wider one volatile with its band kept", () => {
    const capped = buildFillRow(swap(148_500_000n), priced(100_000n), null);
    expect(capped.unpricedReason).toBeNull();
    expect(capped.cost.class).toBe("noise");
    const wide = buildFillRow(swap(148_500_000n), priced(100_100n), null);
    expect(wide.unpricedReason).toBe("volatile");
    // The reference and its band stay for the drawer; no number is printed from them.
    expect(wide.reference?.bandCentiBps).toBe(100_100n);
    expect(wide.cost).toEqual({
      marketOut: null,
      vsMarketCentiBps: null,
      costUsd: null,
      feesUsd: 750_000_000_000_000n,
      lowerBoundCentiBps: null,
      class: null,
    });
    expect(wide.landedNet).toBe(148_499_250n);
  });

  it("does not score a swap worth under $1 at the reference: 0.000754 SOL at $58.81 is dust", () => {
    // SOL→USDC at 58.81 USDC per SOL, USDC at $1 (the arbitrage wallet of decision 0006).
    const at5881: FillReference = {
      ...reference(1_000n),
      price: observed(5_881n * 10n ** 16n, SOL_MINT, USDC),
    };
    const sell = (lamports: bigint, landed: bigint): ParsedSwap => {
      const base = swap(landed);
      return { ...base, sell: { ...base.sell, raw: raw(lamports) } };
    };
    const pricedAt = { reference: at5881, unpricedReason: null } as const;
    const scrap = buildFillRow(sell(754_000n, 130_000n), pricedAt, null);
    expect(scrap.unpricedReason).toBe("dust");
    expect(scrap.cost.vsMarketCentiBps).toBeNull();
    expect(scrap.cost.class).toBeNull();
    expect(scrap.reference).toBe(at5881);
    // 0.02 SOL = $1.1762: scored.
    const small = buildFillRow(sell(20_000_000n, 1_176_000n), pricedAt, null);
    expect(small.unpricedReason).toBeNull();
    expect(small.cost.class).toBe("noise");
  });

  it("never shows an implausible gap as a cost or improvement", () => {
    // 1 SOL at 150 USDC: 437.99 USDC landed is −192% at a 0.1% band.
    const arb = buildFillRow(swap(438_000_000n), priced(1_000n), null);
    expect(arb.unpricedReason).toBe("not_comparable");
    expect(arb.cost.vsMarketCentiBps).toBeNull();
    expect(arb.cost.costUsd).toBeNull();
    expect(arb.cost.class).toBeNull();
    // −3% at a 3.1% band is a plain fill: priced (noise).
    const plain = buildFillRow(swap(154_500_000n), priced(31_000n), null);
    expect(plain.unpricedReason).toBeNull();
    expect(plain.cost.vsMarketCentiBps).toBe(-30_000n);
    expect(plain.cost.class).toBe("noise");
  });

  it("passes an unpriced reason through with no cost", () => {
    const row = buildFillRow(
      swap(148_500_000n),
      { reference: null, unpricedReason: "pending" },
      null,
    );
    expect(row.unpricedReason).toBe("pending");
    expect(row.cost.marketOut).toBeNull();
    expect(row.landedNet).toBeNull(); // the SOL fee has no price without a reference
  });

  it("landedNet = landed − counted fees, exactly, for fees in the buy mint", () => {
    const arb = fc.record({
      landed: fc.bigInt({ min: 0n, max: 10n ** 15n }),
      fee: fc.bigInt({ min: 0n, max: 10n ** 9n }),
      rent: fc.bigInt({ min: 0n, max: 10n ** 7n }),
      tip: fc.bigInt({ min: 0n, max: 10n ** 5n }),
    });
    fc.assert(
      fc.property(arb, ({ landed, fee, rent, tip }) => {
        const fees = [
          thirdPartyFee({ mint: USDC, raw: raw(fee) }, "taker"),
          accountRent(lamports(rent), true),
          tipFee(lamports(tip), "tip", "exact", "other"),
        ];
        const row = buildFillRow(swap(landed, fees), priced(), null);
        expect(row.landedNet).toBe(fee > landed ? null : landed - fee);
      }),
    );
  });
});
