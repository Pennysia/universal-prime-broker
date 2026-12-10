/**
 * Via-UPB rows: a swap made through us carries its order's stages, read from the order's
 * receipt, and the report row equals the receipt row (one builder, same inputs).
 */
import { buildFillRow, type OrderStages } from "@upb/core/fill-row";
import { raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { startJob } from "./job";
import { type OrdersLookup, orderStagesOf, parsedSwapOf, rowFor } from "./rows";
import { createMemoryReportStore } from "./store";
import { SOL, signatureOf, testRpc, USDC, WALLET } from "./testing";
import { NOON, scenarioCoinGecko, scenarioRpc, scenarioSpec } from "./testing-job";
import { AT, E18, observedPrice, pairReference, screenedSwap } from "./testing-rows";
import { queuedView } from "./view";

const swap = screenedSwap(1, SOL, 10n ** 9n, USDC, 150n * 10n ** 6n);
const priced = { reference: pairReference(SOL, USDC, 151n * E18, E18), unpricedReason: null };
const stages: OrderStages = {
  quoteMarket: observedPrice(SOL, "usd", 151n * E18, AT - 30_000),
  quoted: raw(150_500_000n),
  builtMin: raw(149_000_000n),
  simulated: raw(150_200_000n),
};

function orderView(row: OrderView["receipt"]): OrderView {
  return {
    orderId: "order-1",
    state: "landed",
    taker: WALLET as Wallet,
    provider: "jupiter",
    offerId: "offer-1",
    terms: {
      sell: { mint: SOL, raw: raw(10n ** 9n) },
      minOut: { mint: USDC, raw: raw(149_000_000n) },
      expectedOut: { mint: USDC, raw: raw(150_500_000n) },
      fees: [],
    },
    checks: [],
    signature: signatureOf(1),
    failure: null,
    createdAt: unixMs(AT - 40_000),
    submittedAt: unixMs(AT - 30_000),
    settledAt: unixMs(AT + 5_000),
    expiresAt: unixMs(AT + 5_000),
    receipt: row,
  };
}

/** The receipt the orders service builds for this swap. */
const receipt = { orderId: "order-1", row: buildFillRow(parsedSwapOf(swap), priced, stages) };
const lookup = (view: OrderView | null): OrdersLookup => ({
  findBySignature: (signature) => (signature === signatureOf(1) ? view : null),
});

describe("via-UPB rows", () => {
  it("the upb row's ladder equals the receipt's, and so does the whole row", () => {
    const found = orderStagesOf(lookup(orderView(receipt)), swap);
    const row = rowFor(swap, priced, [], found);
    expect(row.via).toBe("upb");
    expect(row.stages).toEqual(receipt.row.stages);
    expect(row).toEqual(receipt.row);
  });

  it("no order, no receipt yet, or a lookup that throws: an external row", () => {
    expect(orderStagesOf(null, swap)).toBeNull();
    expect(orderStagesOf(lookup(null), swap)).toBeNull();
    expect(orderStagesOf(lookup(orderView(null)), swap)).toBeNull();
    const unwired: OrdersLookup = {
      findBySignature: () => {
        throw new Error("not_implemented: orders.findBySignature");
      },
    };
    expect(orderStagesOf(unwired, swap)).toBeNull();
    expect(rowFor(swap, priced, [], null).via).toBe("external");
  });

  it("refuses an order that does not describe this swap", () => {
    const other = screenedSwap(1, SOL, 10n ** 9n, SOL, 150n * 10n ** 6n);
    expect(orderStagesOf(lookup(orderView(receipt)), other)).toBeNull();
    const notMine = { ...orderView(receipt), taker: USDC as string as Wallet };
    expect(orderStagesOf(lookup(notMine), swap)).toBeNull();
    const above = { ...receipt, row: { ...receipt.row, stages: { ...receipt.row.stages } } };
    above.row.stages.builtMin = raw(151_000_000n);
    expect(orderStagesOf(lookup(orderView(above)), swap)).toBeNull();
  });

  it("the job looks the order up, so the report row shows the ladder", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const store = createMemoryReportStore({ clock });
    const spec = scenarioSpec(clock.now());
    store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
    const job = startJob(
      {
        rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
        coingecko: scenarioCoinGecko(clock),
        store,
        clock,
        timers,
        log,
        orders: () => lookup(orderView({ orderId: "order-1", row: { ...receipt.row } })),
      },
      spec,
    );
    await job.done;
    const rows = store.get(spec.reportId)?.view.rows ?? [];
    expect(rows.map((r) => r.via)).toEqual(["upb", "external", "external"]);
    expect(rows[0]?.stages).toMatchObject({
      quoted: 150_500_000n,
      builtMin: 149_000_000n,
      simulated: 150_200_000n,
      landed: 150_000_000n,
    });
  });
});
