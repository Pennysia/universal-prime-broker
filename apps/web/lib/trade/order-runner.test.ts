import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { wallet } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { FillRow } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { decodeRow } from "../report/testing";
import type { Signer } from "../wallet/store";
import { createOrderRunner, RECEIPT_POLL, receiptOutstanding } from "./order-runner";
import { decodeOrder, decodeTicket } from "./testing";

const TAKER = wallet("11111111111111111111111111111111");
const TICKET = decodeTicket(BUILD_TICKET_EXAMPLE);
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
  const intent = { quoteId: "q", offerId: TICKET.offerId, taker: TAKER };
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

  it("knows when a receipt is outstanding", () => {
    expect(receiptOutstanding(landed(null))).toBe(true);
    expect(receiptOutstanding(landed(PENDING_ROW))).toBe(true);
    expect(receiptOutstanding(landed(ROW))).toBe(false);
  });
});
