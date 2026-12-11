import type { PriceFillResult } from "@upb/coingecko/types";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createReceiptQueue, MAX_READS, MAX_REPRICES } from "./receipts";
import { createSettler, SETTLE_INTERVAL_MS } from "./settler";
import { landedOrder } from "./testing-order";

const KEYS = testKeypair();

async function setup(answers: PriceFillResult[]) {
  const clock = fixedClock();
  const log = captureLog();
  const built = await landedOrder(KEYS, clock);
  let priced = 0;
  const coingecko = {
    candles: async () => ({ ok: false as const, reason: "not_found" as const, retryAt: null }),
    priceFill: async (): Promise<PriceFillResult> => {
      const answer = answers[Math.min(priced, answers.length - 1)];
      priced += 1;
      if (answer === undefined) throw new Error("no answer");
      return answer;
    },
  };
  const queue = createReceiptQueue({ rpc: built.chain, coingecko, store: built.store, clock, log });
  return { ...built, clock, log, queue, priced: () => priced };
}

const noPool: PriceFillResult = { reference: null, unpricedReason: "no_pool", retryAt: null };

describe("receipt queue", () => {
  it("writes the receipt of a landed order and is done", async () => {
    const s = await setup([noPool]);
    s.queue.landed(s.order);
    expect(s.queue.pending()).toBe(true);
    await s.queue.run();
    expect(s.store.get(s.order.id)?.receipt?.row.unpricedReason).toBe("no_pool");
    expect(s.queue.pending()).toBe(false);
  });

  it("prices a pending reference again when it is due, and only then", async () => {
    const retryAt = unixMs(fixedClock().now() + 120_000);
    const s = await setup([{ reference: null, unpricedReason: "pending", retryAt }, noPool]);
    s.queue.landed(s.order);
    await s.queue.run();
    expect(s.store.get(s.order.id)?.receipt?.row.unpricedReason).toBe("pending");
    expect(s.queue.pending()).toBe(true);
    s.clock.advance(60_000);
    await s.queue.run();
    expect(s.priced()).toBe(1);
    s.clock.set(retryAt);
    await s.queue.run();
    expect(s.priced()).toBe(2);
    expect(s.store.get(s.order.id)?.receipt?.row.unpricedReason).toBe("no_pool");
    expect(s.queue.pending()).toBe(false);
  });

  it("prices a budget-refused reference again, at most MAX_REPRICES times", async () => {
    const retryAt = unixMs(fixedClock().now() + 30_000);
    const s = await setup([{ reference: null, unpricedReason: "budget", retryAt }]);
    s.queue.landed(s.order);
    for (let i = 0; i < MAX_REPRICES + 3; i += 1) {
      await s.queue.run();
      s.clock.advance(60_000);
    }
    expect(s.priced()).toBe(MAX_REPRICES + 1);
    expect(s.store.get(s.order.id)?.receipt?.row.unpricedReason).toBe("budget");
    expect(s.queue.pending()).toBe(false);
  });

  it("reads a missing transaction again, at most MAX_READS times", async () => {
    const s = await setup([noPool]);
    s.chain.landed.clear();
    s.queue.landed(s.order);
    for (let i = 0; i < MAX_READS + 3; i += 1) await s.queue.run();
    expect(s.chain.count("getTransactions")).toBe(MAX_READS);
    expect(s.queue.pending()).toBe(false);
    expect(s.store.get(s.order.id)?.receipt).toBeNull();
  });

  it("keeps the settler's ticker running until the receipt is written", async () => {
    const s = await setup([noPool]);
    const timers = fakeTimers(s.clock);
    const settler = createSettler({
      store: s.store,
      rpc: s.chain,
      sender: null,
      programAt: () => () => null,
      clock: s.clock,
      timers,
      log: s.log,
      onLanded: (o) => s.queue.landed(o),
      work: s.queue,
    });
    s.queue.landed(s.order);
    settler.wake();
    timers.tick(SETTLE_INTERVAL_MS);
    await settler.drain();
    await settler.drainWork();
    expect(s.store.get(s.order.id)?.receipt).not.toBeNull();
    expect(settler.running()).toBe(false);
  });
});
