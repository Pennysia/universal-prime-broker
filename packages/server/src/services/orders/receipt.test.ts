import type { PriceFillInput, PriceFillResult } from "@upb/coingecko/types";
import { buildFillRow, type ParsedSwap } from "@upb/core/fill-row";
import { centiBps, type Mint, type Price, priceE18, raw, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import { editToken } from "@upb/solana/tx/testing-sim";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { BUDGET_RETRY_MS, readReceipt } from "./receipt";
import { FLOOR, SOL, USDC } from "./testing";
import { landedOrder } from "./testing-order";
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

function pricer(answer: (input: PriceFillInput) => PriceFillResult) {
  const asked: PriceFillInput[] = [];
  return {
    asked,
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
});
