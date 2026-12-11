import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { FillRow } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it, vi } from "vitest";
import { decodeRow } from "../report/testing";
import type { Signer } from "../wallet/store";
import {
  abortableSleep,
  createOrderRunner,
  RECEIPT_POLL,
  receiptOutstanding,
} from "./order-runner";
import { chosenOfferOf, decodeOrder, decodeTicket, signableTicket } from "./testing";

const TAKER = wallet("11111111111111111111111111111111");
const TICKET = signableTicket(decodeTicket(BUILD_TICKET_EXAMPLE), TAKER);
const SUBMITTED = decodeOrder(ORDER_VIEW_EXAMPLE);
const ROW = decodeRow(FILL_ROW_EXAMPLE);
const PENDING_ROW: FillRow = { ...ROW, reference: null, unpricedReason: "pending" };
const landed = (row: FillRow | null): OrderView => ({
  ...SUBMITTED,
  state: "landed",
  receipt: row === null ? null : { orderId: SUBMITTED.orderId, row },
});

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => queueMicrotask(resolve));
};

function setup(reads: OrderView[]) {
  const clock = fixedClock(TICKET.expiresAt - 40_000);
  const timers = fakeTimers(clock);
  let orderReads = 0;
  const signer: Signer = {
    address: TAKER,
    signTransaction: async (bytes) => {
      const out = bytes.slice();
      out.fill(7, 1, 65);
      return out;
    },
  };
  const runner = createOrderRunner({
    clock,
    timers,
    api: {
      build: async () => TICKET,
      submit: async () => SUBMITTED,
      order: async () => {
        orderReads += 1;
        return reads.shift() ?? landed(ROW);
      },
    },
  });
  const intent = {
    quoteId: "q",
    offerId: TICKET.offerId,
    taker: TAKER,
    offer: chosenOfferOf(TICKET),
  };
  /** Runs timers and promises until nothing is due within `ms`. */
  const advance = async (ms: number) => {
    for (let t = 0; t < ms; t += 1_000) {
      timers.tick(1_000);
      await flush();
    }
  };
  return { runner, signer, intent, timers, advance, reads: () => orderReads };
}

describe("createOrderRunner", () => {
  it("drives the order to done, then follows the receipt until its reference is priced", async () => {
    const { runner, signer, intent, advance, reads, timers } = setup([
      landed(null),
      landed(PENDING_ROW),
      landed(ROW),
    ]);
    const phases: string[] = [];
    runner.subscribe(() => phases.push(runner.get()?.phase ?? "none"));
    const run = runner.start(intent, signer);
    await flush();
    await advance(2_000);
    await run;
    expect(runner.get()).toMatchObject({ phase: "done", order: { receipt: null } });
    expect(phases.slice(0, 4)).toEqual(["building", "signing", "submitting", "confirming"]);

    await advance(RECEIPT_POLL.missingMs);
    expect(runner.get()).toMatchObject({
      order: { receipt: { row: { unpricedReason: "pending" } } },
    });
    await advance(RECEIPT_POLL.pendingMs);
    expect(runner.get()).toMatchObject({ order: { receipt: { row: { unpricedReason: null } } } });
    const after = reads();
    await advance(60_000);
    expect(reads()).toBe(after);
    expect(timers.pending()).toBe(0);
  });

  it("dismiss stops following and clears the event", async () => {
    const { runner, signer, intent, advance, reads, timers } = setup([landed(PENDING_ROW)]);
    const run = runner.start(intent, signer);
    await flush();
    await advance(2_000);
    await run;
    runner.dismiss();
    expect(runner.get()).toBeNull();
    const before = reads();
    await advance(60_000);
    expect(reads()).toBe(before);
    expect(timers.pending()).toBe(0);
  });

  it("never replaces the landed order with a read in another state", async () => {
    const { runner, signer, intent, advance } = setup([landed(null), SUBMITTED, landed(ROW)]);
    const run = runner.start(intent, signer);
    await flush();
    await advance(2_000);
    await run;
    expect(runner.get()).toMatchObject({ phase: "done", order: { state: "landed" } });
    await advance(RECEIPT_POLL.missingMs);
    expect(runner.get()).toMatchObject({ order: { state: "landed", receipt: null } });
    await advance(RECEIPT_POLL.missingMs);
    expect(runner.get()).toMatchObject({ order: { state: "landed", receipt: { row: ROW } } });
  });

  it("knows when a receipt is outstanding", () => {
    expect(receiptOutstanding(landed(null))).toBe(true);
    expect(receiptOutstanding(landed(PENDING_ROW))).toBe(true);
    expect(receiptOutstanding(landed(ROW))).toBe(false);
  });
});

describe("abortableSleep", () => {
  it("removes its abort listener when the timer fires, and rejects on abort", async () => {
    const timers = fakeTimers();
    const pause = abortableSleep(timers);
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    for (let i = 0; i < 3; i += 1) {
      const done = pause(2_000, controller.signal);
      timers.tick(2_000);
      await done;
    }
    expect(added).toHaveBeenCalledTimes(3);
    expect(removed).toHaveBeenCalledTimes(3);
    expect(removed.mock.calls.map((call) => call[1])).toEqual(
      added.mock.calls.map((call) => call[1]),
    );

    const pending = pause(2_000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(timers.pending()).toBe(0);
  });
});
