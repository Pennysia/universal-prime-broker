import { describe, expect, it } from "vitest";
import { marketOut, needsRiskTick, offerVsMarket, shopReference } from "./market";
import {
  type Mint,
  mint,
  type Price,
  type PriceE18,
  type Raw,
  raw,
  type UnixMs,
  unixMs,
} from "./model/amount";
import { MAX_AGE_MS, type Observed } from "./model/observed";

const NOW = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const E18 = 10n ** 18n;

function usd(base: Mint, value: bigint, age: number | null = 5_000): Observed<Price> {
  return {
    value: { value: value as PriceE18, base, quote: "usd" },
    source: { id: "coingecko", endpoint: "simple token price" },
    observedAt: age === null ? null : ((NOW - age) as UnixMs),
    fetchedAt: NOW,
  };
}

const oneSol = { mint: SOL, raw: raw("1000000000") };
const out = (n: bigint) => ({ out: { mint: USDC, raw: n as Raw } });

describe("marketOut", () => {
  it("converts the sell amount through two USD prices, rounded down", () => {
    expect(marketOut(oneSol, 9, 6, usd(SOL, 150n * E18), usd(USDC, E18))).toBe(150_000_000n);
    // USDC at $0.9998: 1 SOL buys 150.030006... USDC
    const usdc = usd(USDC, 999_800_000_000_000_000n);
    expect(marketOut(oneSol, 9, 6, usd(SOL, 150n * E18), usdc)).toBe(150_030_006n);
  });

  it("rounds once, not through a rounded cross price", () => {
    // 3,000,000 USDC at $1 for SOL at $3 is exactly 1,000,000 SOL; a floored cross price
    // (0.333333333333333333) would give one raw unit less
    const sell = { mint: USDC, raw: raw(3_000_000_000_000n) };
    expect(marketOut(sell, 6, 9, usd(USDC, E18), usd(SOL, 3n * E18))).toBe(10n ** 15n);
  });

  it("is null when the result does not fit in u64", () => {
    const sell = { mint: USDC, raw: raw(10n ** 18n) };
    expect(marketOut(sell, 0, 9, usd(USDC, E18), usd(SOL, E18))).toBeNull();
  });

  it("is null without both prices and refuses non-USD or wrong-mint prices", () => {
    expect(marketOut(oneSol, 9, 6, null, usd(USDC, E18))).toBeNull();
    expect(marketOut(oneSol, 9, 6, usd(SOL, 150n * E18), null)).toBeNull();
    const notUsd: Observed<Price> = {
      ...usd(SOL, E18),
      value: { value: E18 as PriceE18, base: SOL, quote: USDC },
    };
    expect(() => marketOut(oneSol, 9, 6, notUsd, usd(USDC, E18))).toThrow(/unit/);
    expect(() => marketOut(oneSol, 9, 6, usd(USDC, E18), usd(USDC, E18))).toThrow(/unit/);
  });
});

describe("offerVsMarket", () => {
  const ref = (sellAge: number | null, buyAge: number | null = 5_000) =>
    shopReference(oneSol, 9, 6, usd(SOL, 150n * E18, sellAge), usd(USDC, E18, buyAge));

  it("measures gross out against the market: positive = worse", () => {
    expect(offerVsMarket(out(148_500_000n), ref(5_000), NOW)).toEqual({
      costCentiBps: 10_000n,
      reason: null,
      gateKnown: true,
    });
    expect(offerVsMarket(out(151_500_000n), ref(5_000), NOW).costCentiBps).toBe(-10_000n);
    expect(offerVsMarket(out(150_000_000n), ref(5_000), NOW).costCentiBps).toBe(0n);
  });

  it("has no cost without a reference", () => {
    const none = { sell: null, buy: null, marketOut: null };
    expect(offerVsMarket(out(1n), none, NOW)).toEqual({
      costCentiBps: null,
      reason: "no_reference",
      gateKnown: false,
    });
  });

  it("shows a cost between the gate and display ages, but not for the gate", () => {
    const result = offerVsMarket(out(148_500_000n), ref(MAX_AGE_MS.shopGate + 1), NOW);
    expect(result).toEqual({ costCentiBps: 10_000n, reason: null, gateKnown: false });
  });

  it("shows nothing past the display age", () => {
    const result = offerVsMarket(out(148_500_000n), ref(5_000, MAX_AGE_MS.shopDisplay + 1), NOW);
    expect(result).toEqual({ costCentiBps: null, reason: "stale_reference", gateKnown: false });
  });

  it("shows the cost for an unknown age but never counts it for the gate", () => {
    const result = offerVsMarket(out(148_500_000n), ref(null), NOW);
    expect(result).toEqual({ costCentiBps: 10_000n, reason: "age_unknown", gateKnown: false });
  });

  it("refuses a reference priced for another output mint", () => {
    expect(() => offerVsMarket({ out: { mint: SOL, raw: 1n as Raw } }, ref(0), NOW)).toThrow(
      /unit/,
    );
  });
});

describe("needsRiskTick", () => {
  type VsMarket = Parameters<typeof needsRiskTick>[0];
  const vs = (cost: bigint | null, gateKnown: boolean): VsMarket => ({
    costCentiBps: cost as VsMarket["costCentiBps"],
    reason: cost === null ? "no_reference" : gateKnown ? null : "age_unknown",
    gateKnown,
  });

  it.each([
    ["just under 500 bps", vs(49_999n, true), false],
    ["at 500 bps", vs(50_000n, true), true],
    ["an improvement", vs(-90_000n, true), false],
    ["an unknown age", vs(100n, false), true],
    ["no reference", vs(null, false), true],
  ])("%s → %s", (_name, vsMarket, expected) => {
    expect(needsRiskTick(vsMarket)).toBe(expected);
  });
});
