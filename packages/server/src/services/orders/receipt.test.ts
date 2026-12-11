import type { CandleSeries, CgResult, PriceFillInput, PriceFillResult } from "@upb/coingecko/types";
import { buildFillRow, type ParsedSwap } from "@upb/core/fill-row";
import { centiBps, type Mint, type Price, priceE18, raw, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Observed } from "@upb/core/model/observed";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import { editToken } from "@upb/solana/tx/testing-sim";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { OWN_SWAP_LOOKBACK_MS, OWN_SWAP_SCAN_CAP } from "./own-swaps";
import { BUDGET_RETRY_MS, readReceipt } from "./receipt";
import { FLOOR, SOL, USDC, USDC_LEG } from "./testing";
import { landedOrder } from "./testing-order";
import {
  JUP,
  JUP_LEG,
  pricedWith,
  receiptCoinGecko,
  solUsdSeries,
  USDC_PER_SOL,
  usdcJupReference,
} from "./testing-receipt";
import { DELIVERED } from "./testing-world";

const KEYS = testKeypair();
const E18 = 10n ** 18n;

function observed(base: Mint, quote: Mint | "usd", value: bigint, at: number): Observed<Price> {
  return {
    value: { value: priceE18(value), base, quote },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: unixMs(at),
    fetchedAt: unixMs(at),
  };
}

function reference(at: number): FillReference {
  return {
    price: observed(SOL, USDC, 150n * E18, at - 80_000),
    ageUpperS: 80,
    bandCentiBps: centiBps(1_000n),
    evidence: {
      method: "pair_1m",
      pools: ["11111111111111111111111111111112"],
      tokenParam: [SOL],
      timeframe: "minute",
      lastCandleStart: unixMs(at - 80_000),
      window: { from: unixMs(at - 260_000), to: unixMs(at) },
      distinctPrices: 3,
      steppedBackFrom: null,
    },
    buyUsd: observed(USDC, "usd", E18, at - 80_000),
  };
}

/** No candles: SOL in USD is never needed for a SOL leg, so these tests never ask. */
async function noCandles(): Promise<CgResult<CandleSeries>> {
  throw new Error("candles not expected");
}

function pricer(answer: (input: PriceFillInput) => PriceFillResult) {
  const asked: PriceFillInput[] = [];
  return {
    asked,
    candles: noCandles,
    priceFill: async (input: PriceFillInput) => {
      asked.push(input);
      return answer(input);
    },
  };
}

/** The swap exactly as the report reads a landed transaction (parse, reviewed legs, venue). */
function asReportReadsIt(tx: Parameters<typeof parseWalletSwap>[0]): ParsedSwap {
  const parsed = parseWalletSwap(tx, tx.feePayer);
  if (!parsed.ok || tx.blockTime === null) throw new Error("not a swap");
  const leg = (l: { mint: Mint; raw: bigint }) => {
    const token = reviewedToken(l.mint);
    if (token === null) throw new Error("not reviewed");
    return {
      ...l,
      raw: raw(l.raw),
      decimals: token.decimals,
      program: token.program,
      symbol: token.symbol,
    };
  };
  const venue = venueOf(tx);
  return {
    signature: tx.signature,
    slot: tx.slot,
    blockTime: tx.blockTime,
    wallet: KEYS.wallet,
    sell: leg(parsed.swap.sell),
    buy: leg(parsed.swap.buy),
    venue: { programs: [...venue.programs], label: venue.label },
    fees: parsed.swap.fees,
    anomalous: false,
  };
}

describe("readReceipt", () => {
  it("is the report row for the same order: one buildFillRow on the same inputs", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const cg = pricer((input) => ({
      reference: reference(input.fill.blockTime),
      unpricedReason: null,
      ownTradeInWindow: false,
    }));
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done" || order.signature === null) return;
    const tx = chain.landed.get(order.signature);
    if (tx === undefined) throw new Error("no tx");
    const result = await cg.priceFill(cg.asked[0] as PriceFillInput);
    const reportRow = buildFillRow(
      asReportReadsIt(tx),
      { reference: result.reference, unpricedReason: null, ownTradeInWindow: false },
      order.stages,
    );
    expect(outcome.receipt).toEqual({ orderId: order.id, row: reportRow });
    expect(outcome.receipt.row).toMatchObject({ via: "upb", unpricedReason: null });
    expect(outcome.receipt.row.stages).toEqual({ ...order.stages, landed: DELIVERED });
    expect(outcome.repriceAt).toBeNull();
    expect(chain.count("getTransactions")).toBe(1);
  });

  it("asks priceFill for the landed fill with the reviewed decimals and pinned pools", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    const [input] = cg.asked;
    expect(input?.fill).toMatchObject({
      signature: order.signature,
      wallet: KEYS.wallet,
      sell: { mint: SOL, decimals: 9 },
      buy: { mint: USDC, raw: DELIVERED, decimals: 6 },
    });
    expect(input?.ownSwaps).toEqual([]);
    expect(input?.fill).toMatchObject({ slot: chain.landed.get(order.signature ?? "")?.slot });
    expect(input?.pinnedPools.get(SOL)).toBe(reviewedToken(SOL)?.referencePool);
  });

  it("stays pending until the candles are final and says when to price again", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const retryAt = unixMs(clock.now() + 120_000);
    const cg = pricer(() => ({ reference: null, unpricedReason: "pending", retryAt }));
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toMatchObject({ kind: "done", repriceAt: retryAt });
    if (outcome.kind === "done") {
      expect(outcome.receipt.row).toMatchObject({ unpricedReason: "pending", reference: null });
      expect(outcome.receipt.row.stages.landed).toBe(DELIVERED);
    }
  });

  it("prices again when the budget refused, at the time priceFill gave", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const retryAt = unixMs(clock.now() + 30_000);
    const cg = pricer(() => ({ reference: null, unpricedReason: "budget", retryAt }));
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toMatchObject({ kind: "done", repriceAt: retryAt });
    if (outcome.kind === "done") expect(outcome.receipt.row.unpricedReason).toBe("budget");
  });

  it("prices again a budget minute later when the budget refusal was thrown", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const cg = {
      candles: noCandles,
      priceFill: async (): Promise<PriceFillResult> => {
        throw new ApiError("budget_exhausted", "budget");
      },
    };
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toMatchObject({
      kind: "done",
      repriceAt: clock.now() + BUDGET_RETRY_MS,
    });
    if (outcome.kind === "done") expect(outcome.receipt.row.unpricedReason).toBe("budget");
  });

  it("keeps the landed amount when pricing throws, with a reason", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const cg = {
      candles: noCandles,
      priceFill: async (): Promise<PriceFillResult> => {
        throw new ApiError("plan_error", "plan");
      },
    };
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toMatchObject({ kind: "done", repriceAt: null });
    if (outcome.kind === "done") expect(outcome.receipt.row.unpricedReason).toBe("plan_error");
  });

  it("reads again later when the node has no transaction yet", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    chain.landed.clear();
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    expect(await readReceipt({ rpc: chain, coingecko: cg, clock }, order)).toEqual({
      kind: "retry",
    });
    expect(cg.asked).toEqual([]);
  });

  it("gives no receipt for a fill below the signed minimum", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock, (post, built) => {
      const output = built.contexts.get(built.order.id)?.accounts.output;
      if (output !== undefined) editToken(post, output, (s) => ({ ...s, amount: FLOOR - 1n }));
    });
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    expect(await readReceipt({ rpc: chain, coingecko: cg, clock }, order)).toEqual({
      kind: "unreadable",
      reason: "below_signed_minimum",
    });
  });

  it("gives priceFill the wallet's own swaps before the fill, as a report finds them", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx === undefined || tx.blockTime === null) throw new Error("no tx");
    const at = tx.blockTime;
    const earlier = { ...tx, signature: "earlier-own-swap", slot: tx.slot - 150n };
    const earlierAt = unixMs(at - 90_000);
    chain.landed.set(earlier.signature, { ...earlier, blockTime: earlierAt });
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      { signature: earlier.signature, slot: earlier.slot, blockTime: earlierAt, failed: false },
      {
        signature: "too-old",
        slot: tx.slot - 9_000n,
        blockTime: unixMs(at - OWN_SWAP_LOOKBACK_MS - 1_000),
        failed: false,
      },
    ];
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(cg.asked[0]?.ownSwaps).toEqual([
      { signature: "earlier-own-swap", blockTime: earlierAt, mints: [SOL, USDC] },
    ]);
    // The fill itself and the swap older than any reference window are never read again.
    const read = chain.calls.filter((c) => c.method === "getTransactions").flatMap((c) => c.args);
    expect(read.flat()).toEqual([tx.signature, "earlier-own-swap"]);
  });

  it("keeps an own swap in the fill's second, at an earlier slot, as the report does", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx === undefined || tx.blockTime === null) throw new Error("no tx");
    const at = tx.blockTime;
    chain.landed.set("same-second-swap", {
      ...tx,
      signature: "same-second-swap",
      slot: tx.slot - 1n,
    });
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      { signature: "same-second-swap", slot: tx.slot - 1n, blockTime: at, failed: false },
    ];
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(cg.asked[0]?.ownSwaps).toEqual([
      { signature: "same-second-swap", blockTime: at, mints: [SOL, USDC] },
    ]);
  });

  it("scans from the fill, so later signatures never crowd out the window", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx === undefined || tx.blockTime === null) throw new Error("no tx");
    const at = tx.blockTime;
    const earlierAt = unixMs(at - 90_000);
    chain.landed.set("earlier-own-swap", {
      ...tx,
      signature: "earlier-own-swap",
      slot: tx.slot - 150n,
      blockTime: earlierAt,
    });
    // A busy wallet: 101 signatures after the fill, newest first, before the fill itself.
    const after = Array.from({ length: 101 }, (_, i) => ({
      signature: `after-${i}`,
      slot: tx.slot + BigInt(101 - i),
      blockTime: unixMs(at + 60_000 + (101 - i) * 1_000),
      failed: false,
    }));
    chain.history = [
      ...after,
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      { signature: "earlier-own-swap", slot: tx.slot - 150n, blockTime: earlierAt, failed: false },
    ];
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(cg.asked[0]?.ownSwaps).toEqual([
      { signature: "earlier-own-swap", blockTime: earlierAt, mints: [SOL, USDC] },
    ]);
    const pages = chain.calls.filter((c) => c.method === "getSignaturesForAddress");
    expect(pages[0]?.args[1]).toMatchObject({ before: tx.signature });
  });

  it("reads the receipt again when the scan stops before the window's start", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx === undefined || tx.blockTime === null) throw new Error("no tx");
    const at = tx.blockTime;
    // A busy wallet: as many signatures in the window as the scan keeps, then an own swap.
    const busy = Array.from({ length: OWN_SWAP_SCAN_CAP }, (_, i) => ({
      signature: `busy-${i}`,
      slot: tx.slot - BigInt(i + 1),
      blockTime: unixMs(at - 1_000 - i * 1_000),
      failed: false,
    }));
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      ...busy,
      {
        signature: "earlier-own-swap",
        slot: tx.slot - 900n,
        blockTime: unixMs(at - 400_000),
        failed: false,
      },
    ];
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toEqual({ kind: "retry" });
    expect(cg.asked).toEqual([]);
  });

  it("reads the receipt again when failed transactions use up the scan's pages", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx === undefined || tx.blockTime === null) throw new Error("no tx");
    const at = tx.blockTime;
    const failed = Array.from({ length: OWN_SWAP_SCAN_CAP * 5 }, (_, i) => ({
      signature: `failed-${i}`,
      slot: tx.slot - BigInt(i + 1),
      blockTime: unixMs(at - 1_000),
      failed: true,
    }));
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      ...failed,
      {
        signature: "earlier-own-swap",
        slot: tx.slot - 9_000n,
        blockTime: unixMs(at - 400_000),
        failed: false,
      },
    ];
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
    expect(outcome).toEqual({ kind: "retry" });
    expect(cg.asked).toEqual([]);
  });

  it("reads the receipt again when the wallet's own swaps cannot be listed", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    chain.getSignaturesForAddress = async () => {
      throw new ApiError("upstream_unavailable", "rpc down");
    };
    const cg = pricer(() => ({ reference: null, unpricedReason: "no_pool", retryAt: null }));
    await expect(readReceipt({ rpc: chain, coingecko: cg, clock }, order)).rejects.toThrow();
    expect(cg.asked).toEqual([]);
  });

  describe("SOL fees when neither leg is SOL (USDC→JUP)", () => {
    const pair = { sell: USDC_LEG, buy: JUP_LEG };

    it("converts them at SOL's USD candle at the fill, so the net is known", async () => {
      const clock = fixedClock();
      const { order, chain } = await landedOrder(KEYS, clock, undefined, pair);
      const tx = chain.landed.get(order.signature ?? "");
      if (tx?.blockTime == null) throw new Error("no tx");
      const at = tx.blockTime;
      const cg = receiptCoinGecko(
        (input) => pricedWith(usdcJupReference(input.fill.blockTime)),
        (query) => ({ ok: true, value: solUsdSeries(query, at, at + 600_000) }),
      );
      const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
      if (outcome.kind !== "done") throw new Error(outcome.kind);
      expect(cg.candleQueries).toHaveLength(1);
      expect(cg.candleQueries[0]).toMatchObject({
        pool: reviewedToken(SOL)?.referencePool,
        timeframe: "minute",
        currency: "usd",
        token: SOL,
      });
      const row = outcome.receipt.row;
      expect(row.buy.mint).toBe(JUP);
      expect(row.landedNet).not.toBeNull();
      // Each SOL fee line at $150 per SOL in JUP at $0.50 (300 JUP per SOL), rounded up.
      const jupPerSol = USDC_PER_SOL * 2n;
      const inJup = row.fees
        .filter((f) => !f.recoverable && f.payer === "wallet" && f.amount.mint === SOL)
        .reduce(
          (sum, f) => sum + (f.amount.raw * jupPerSol * 10n ** 6n + 10n ** 9n - 1n) / 10n ** 9n,
          0n,
        );
      expect(inJup).toBeGreaterThan(0n);
      expect(row.landedNet).toBe(DELIVERED - inJup);
      expect(outcome.repriceAt).toBeNull();
    });

    it("leaves the net unknown without SOL's USD candle, never a guess", async () => {
      const clock = fixedClock();
      const { order, chain } = await landedOrder(KEYS, clock, undefined, pair);
      const cg = receiptCoinGecko((input) => pricedWith(usdcJupReference(input.fill.blockTime)));
      const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
      if (outcome.kind !== "done") throw new Error(outcome.kind);
      expect(outcome.receipt.row.landedNet).toBeNull();
      expect(outcome.receipt.row.reference).not.toBeNull();
      expect(outcome.repriceAt).toBeNull();
    });

    it("prices again once SOL's candle is final", async () => {
      const clock = fixedClock();
      const { order, chain } = await landedOrder(KEYS, clock, undefined, pair);
      const tx = chain.landed.get(order.signature ?? "");
      if (tx?.blockTime == null) throw new Error("no tx");
      const at = tx.blockTime;
      const cg = receiptCoinGecko(
        (input) => pricedWith(usdcJupReference(input.fill.blockTime)),
        (query) => ({ ok: true, value: solUsdSeries(query, at, at + 5_000) }),
      );
      const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
      if (outcome.kind !== "done") throw new Error(outcome.kind);
      expect(outcome.receipt.row.landedNet).toBeNull();
      expect(outcome.repriceAt).toBe(Math.floor(at / 60_000) * 60_000 + INDEX_LAG_MS);
    });

    it("asks for no candle when the bought token has no USD value", async () => {
      const clock = fixedClock();
      const { order, chain } = await landedOrder(KEYS, clock, undefined, pair);
      const cg = receiptCoinGecko((input) =>
        pricedWith({ ...usdcJupReference(input.fill.blockTime), buyUsd: null }),
      );
      await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
      expect(cg.candleQueries).toEqual([]);
    });
  });
});
