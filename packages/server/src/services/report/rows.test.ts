import {
  centiBps,
  type Mint,
  type Price,
  priceE18,
  raw,
  type UnixMs,
  unixMs,
  type Wallet,
} from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import type { StoredOrder } from "../../apis";
import type { ReportSwap } from "./discover";
import {
  type OrdersLookup,
  orderStagesOf,
  parsedSwapOf,
  rowFor,
  solUsdNear,
  solUsdObservations,
  UNSUPPORTED,
} from "./rows";
import type { ScreenedSwap } from "./screen";
import { addressOf, mintOf, SOL, signatureOf, USDC, VENUE, WALLET } from "./testing";

const E18 = 10n ** 18n;
const AT = unixMs(Date.UTC(2026, 11, 10, 12, 0, 20));
const BONK = mintOf(51);

const observed = (base: Mint, quote: Mint | "usd", value: bigint, at: number): Observed<Price> => ({
  value: { value: priceE18(value), base, quote },
  source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
  observedAt: unixMs(at),
  fetchedAt: unixMs(at + 3_600_000),
});

const baseFee = (lamports: bigint): FeeLine => ({
  kind: "base",
  amount: { mint: SOL, raw: raw(lamports) },
  basis: "exact",
  payer: "wallet",
  recoverable: false,
  to: null,
});

function screened(sell: Mint, sellRaw: bigint, buy: Mint, buyRaw: bigint, at: UnixMs = AT) {
  const legOf = (m: Mint, amount: bigint) => ({
    mint: m,
    raw: raw(amount),
    decimals: m === SOL ? 9 : m === USDC ? 6 : 5,
    program: "spl-token" as const,
    symbol: m === SOL ? "SOL" : m === USDC ? "USDC" : null,
  });
  const found: ReportSwap = {
    swap: {
      signature: signatureOf(1),
      slot: 300_000_000n,
      blockTime: at,
      wallet: WALLET as ReportSwap["swap"]["wallet"],
      sell: { mint: sell, raw: raw(sellRaw), decimals: null },
      buy: { mint: buy, raw: raw(buyRaw), decimals: null },
      fees: [baseFee(5_000n)],
      sponsored: false,
    },
    blockTime: at,
    venue: { programs: [VENUE as ReportSwap["venue"]["programs"][number]], label: "Raydium CPMM" },
    candidates: [addressOf(41)],
  };
  const s: ScreenedSwap = {
    found,
    sell: legOf(sell, sellRaw),
    buy: legOf(buy, buyRaw),
    refused: null,
  };
  return s;
}

/** 151 USDC per SOL, observed 80 s before the fill, band 10 bps, USDC at $1. */
const reference: FillReference = {
  price: observed(SOL, USDC, 151n * E18, AT - 80_000),
  ageUpperS: 80,
  bandCentiBps: centiBps(1_000n),
  evidence: {
    method: "pair_1m",
    pools: [addressOf(41)],
    tokenParam: [SOL],
    timeframe: "minute",
    lastCandleStart: unixMs(AT - 80_000),
    window: { from: unixMs(AT - 260_000), to: AT },
    distinctPrices: 3,
    steppedBackFrom: null,
  },
  buyUsd: observed(USDC, "usd", E18, AT - 80_000),
};

describe("rowFor", () => {
  it("builds the hand-checked row for 1 SOL → 150 USDC against 151", () => {
    const row = rowFor(
      screened(SOL, 1_000_000_000n, USDC, 150_000_000n),
      {
        reference,
        unpricedReason: null,
      },
      [],
    );
    expect(row).toMatchObject({
      signature: signatureOf(1),
      via: "external",
      venue: { label: "Raydium CPMM" },
      stages: { quoted: null, builtMin: null, simulated: null, landed: 150_000_000n },
      // 5,000 lamports × 151 USDC/SOL = 0.000755 USDC = 755 raw.
      landedNet: 149_999_245n,
      unpricedReason: null,
      flags: [],
    });
    expect(row.cost).toEqual({
      // 1 SOL at 151 = 151 USDC.
      marketOut: 151_000_000n,
      // (151 − 150) / 151 = 66.225 bps, rounded up to 6,623 centi-bps.
      vsMarketCentiBps: 6_623n,
      costUsd: E18,
      feesUsd: 755n * 10n ** 12n,
      lowerBoundCentiBps: 5_623n,
      class: "cost",
    });
  });

  it("shows a refused mint with its amounts and fees, never priced", () => {
    const row = rowFor(screened(SOL, 1_000_000_000n, USDC, 150_000_000n), UNSUPPORTED, []);
    expect(row).toMatchObject({ reference: null, unpricedReason: "unsupported_token" });
    expect(row.cost).toMatchObject({ marketOut: null, costUsd: null, class: null });
    expect(row.fees).toHaveLength(1);
    expect(row.landedNet).toBeNull();
  });

  it("converts SOL fees with a nearby SOL/USD observation when neither leg is SOL", () => {
    const s = screened(USDC, 10_000_000n, BONK, 1_000_000_000n);
    // 10 USDC → 10,000 BONK (5 decimals) at 1,000 BONK per USDC; BONK at $0.001.
    const ref: FillReference = {
      ...reference,
      price: observed(USDC, BONK, 1_000n * E18, AT - 80_000),
      evidence: { ...reference.evidence, tokenParam: [USDC] },
      buyUsd: observed(BONK, "usd", E18 / 1_000n, AT - 80_000),
    };
    const solUsd = [observed(SOL, "usd", 150n * E18, AT - 60_000)];
    const row = rowFor(s, { reference: ref, unpricedReason: null }, solUsd);
    // 5,000 lamports × $150/SOL = $0.00075 = 0.75 BONK = 75,000 raw (5 decimals).
    expect(row.landedNet).toBe(1_000_000_000n - 75_000n);
    expect(rowFor(s, { reference: ref, unpricedReason: null }, []).landedNet).toBeNull();
  });

  it("maps the swap for the core builder", () => {
    const swap = parsedSwapOf(screened(SOL, 1n, USDC, 2n));
    expect(swap).toMatchObject({ anomalous: false, blockTime: AT, sell: { decimals: 9 } });
  });
});

describe("SOL/USD observations", () => {
  const near = (at: number) => observed(SOL, "usd", 150n * E18, at);

  it("collects only SOL/USD legs from the job's references", () => {
    const solRef = { ...reference, buyUsd: near(AT) };
    const got = solUsdObservations([
      null,
      { reference, unpricedReason: null },
      { reference: solRef, unpricedReason: null },
    ]);
    expect(got).toEqual([near(AT)]);
  });

  it("prefers the nearest observation at or before the fill", () => {
    const list = [near(AT - 300_000), near(AT - 10_000), near(AT + 5_000)];
    expect(solUsdNear(list, AT)(SOL, "usd")?.observedAt).toBe(AT - 10_000);
    expect(solUsdNear([near(AT + 5_000)], AT)(SOL, "usd")?.observedAt).toBe(AT + 5_000);
    expect(solUsdNear(list, AT)(USDC, "usd")).toBeNull();
    expect(solUsdNear([], AT)(SOL, "usd")).toBeNull();
  });

  it("skips an observation netOut would refuse for one just after the fill", () => {
    const old = near(AT - 3 * 3_600_000);
    expect(solUsdNear([old, near(AT + 10_000)], AT)(SOL, "usd")?.observedAt).toBe(AT + 10_000);
    // Too old, or too far ahead: nothing rather than a value netOut refuses.
    expect(solUsdNear([old, near(AT + 31_000)], AT)(SOL, "usd")).toBeNull();
  });

  it("gives a non-SOL row landedNet from a SOL/USD observation just after it", () => {
    const usdcBonk = screened(USDC, 10n ** 6n, BONK, 10n ** 5n);
    const bonkRef = {
      ...reference,
      price: observed(USDC, BONK, E18, AT - 80_000),
      buyUsd: observed(BONK, "usd", E18, AT - 80_000),
    };
    const priced = { reference: bonkRef, unpricedReason: null, ownTradeInWindow: false };
    const solUsd = [near(AT - 3 * 3_600_000), near(AT + 10_000)];
    expect(rowFor(usdcBonk, priced, solUsd).landedNet).not.toBeNull();
    expect(rowFor(usdcBonk, priced, [near(AT - 3 * 3_600_000)]).landedNet).toBeNull();
  });
});

describe("orderStagesOf fallback to StoredOrder.stages", () => {
  function storedWithoutReceipt(overrides: Partial<StoredOrder> = {}): StoredOrder {
    return {
      id: "o_order-0000000001",
      state: "landed",
      taker: WALLET as Wallet,
      offer: {
        id: "jupiter:1",
        provider: "jupiter",
        sell: { mint: SOL, raw: raw(1_000_000_000n) },
        out: { mint: USDC, raw: raw(150_500_000n) },
        floor: { raw: raw(149_000_000n), enforcedBy: "lighthouse" },
        fees: [],
        net: { gross: raw(150_500_000n), fees: null, net: null, conversion: [] },
        vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
        route: { hops: [] },
        providerImpactPct: null,
        quotedAt: unixMs(AT - 40_000),
        expiresAt: unixMs(AT - 30_000),
      },
      terms: {
        sell: { mint: SOL, raw: raw(1_000_000_000n) },
        minOut: { mint: USDC, raw: raw(149_000_000n) },
        expectedOut: { mint: USDC, raw: raw(150_200_000n) },
        fees: [],
      },
      checks: [],
      message: Uint8Array.of(0x80, 1, 0, 1),
      lastValidBlockHeight: 1_000n,
      createdAt: unixMs(AT - 40_000),
      expiresAt: unixMs(AT + 5_000),
      signature: signatureOf(1),
      signedWire: Uint8Array.of(1, 2, 3),
      submittedAt: unixMs(AT - 30_000),
      settledAt: unixMs(AT),
      failure: null,
      stages: {
        quoteMarket: observed(SOL, USDC, 151n * E18, AT - 40_000),
        quoted: raw(150_500_000n),
        builtMin: raw(149_000_000n),
        simulated: raw(150_200_000n),
      },
      receipt: null,
      ...overrides,
    };
  }

  const swap = screened(SOL, 1_000_000_000n, USDC, 150_000_000n);
  const lookup = (order: StoredOrder | null): OrdersLookup => ({
    findBySignature: (sig) => (sig === signatureOf(1) ? order : null),
  });

  it("derives via: upb and stages from StoredOrder.stages when receipt is still null", () => {
    const order = storedWithoutReceipt();
    const stages = orderStagesOf(lookup(order), swap);
    expect(stages).toEqual(order.stages);
    const row = rowFor(swap, { reference, unpricedReason: null }, [], stages);
    expect(row.via).toBe("upb");
    expect(row.stages).toEqual({ ...order.stages, landed: 150_000_000n });
  });

  it("refuses StoredOrder.stages when mints, wallet, or builtMin do not match", () => {
    const wrongMint = storedWithoutReceipt({
      terms: {
        sell: { mint: SOL, raw: raw(1_000_000_000n) },
        minOut: { mint: BONK, raw: raw(149_000_000n) },
        expectedOut: { mint: BONK, raw: raw(150_200_000n) },
        fees: [],
      },
    });
    expect(orderStagesOf(lookup(wrongMint), swap)).toBeNull();
    const wrongWallet = storedWithoutReceipt({ taker: USDC as string as Wallet });
    expect(orderStagesOf(lookup(wrongWallet), swap)).toBeNull();
    const minTooHigh = storedWithoutReceipt({
      stages: { ...storedWithoutReceipt().stages, builtMin: raw(151_000_000n) },
    });
    expect(orderStagesOf(lookup(minTooHigh), swap)).toBeNull();
  });
});
