import { base58Encode } from "@upb/core/model/base58";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { createOrdersApi, orderStages } from "./api";
import { readReceipt } from "./receipt";
import { builtOrder, landedOrder } from "./testing-order";
import { viewOf } from "./view";

const KEYS = testKeypair();

async function setup() {
  const clock = fixedClock();
  const landed = await landedOrder(KEYS, clock);
  const coingecko = {
    candles: async () => ({ ok: false as const, reason: "not_found" as const, retryAt: null }),
    priceFill: async () => ({ reference: null, unpricedReason: "no_pool" as const, retryAt: null }),
  };
  const outcome = await readReceipt({ rpc: landed.chain, coingecko, clock }, landed.order);
  if (outcome.kind !== "done") throw new Error("no receipt");
  landed.store.update(landed.order.id, (o) => ({ ...o, receipt: outcome.receipt }));
  clock.advance(1); // a new order id (the test random follows the clock)
  const other = await builtOrder(testKeypair(9), clock, { store: landed.store });
  landed.chain.calls.length = 0;
  return { clock, landed, other, api: createOrdersApi({ store: landed.store, clock }) };
}

describe("OrdersApi", () => {
  it("finds orders by signature and by id, as a lookup table", async () => {
    const { landed, other, api, clock } = await setup();
    const signature = landed.order.signature ?? "";
    const stored = landed.store.get(landed.order.id);
    if (stored === null) throw new Error("lost");
    const table: [string, string, string | null][] = [
      ["the landed order's signature", signature, landed.order.id],
      ["another valid signature", base58Encode(new Uint8Array(64).fill(3)), null],
      ["the built order's would-be signature", base58Encode(other.signature), null],
      ["text that is not base58", "0OIl-not-a-signature", null],
      ["an empty string", "", null],
    ];
    for (const [, input, expected] of table) {
      expect(api.findBySignature(input)?.orderId ?? null).toBe(expected);
    }
    expect(api.findBySignature(signature)).toEqual(viewOf(stored, clock.now()));
    expect(api.get(landed.order.id)).toEqual(viewOf(stored, clock.now()));
    expect(api.get(other.order.id)?.state).toBe("built");
  });

  it("answers null, never throws, for anything that is not one of our ids", async () => {
    const { api } = await setup();
    for (const id of ["meta-probe", "", "o_unknownorder000000000", "x".repeat(200)]) {
      expect(api.get(id)).toBeNull();
    }
  });

  it("gives a landed order's stages from its receipt, without the landed amount", async () => {
    const { landed, other, api } = await setup();
    const view = api.findBySignature(landed.order.signature ?? "");
    if (view === null) throw new Error("not found");
    expect("stages" in view).toBe(false);
    expect("offer" in view).toBe(false);
    expect(orderStages(view)).toEqual(landed.order.stages);
    const built = api.get(other.order.id);
    expect(built === null ? "missing" : orderStages(built)).toBeNull();
    // Before a receipt is written, OrderView exposes no stages (receipt stays null).
    landed.store.update(landed.order.id, (o) => ({ ...o, receipt: null }));
    const withoutReceipt = api.findBySignature(landed.order.signature ?? "");
    expect(withoutReceipt?.receipt).toBeNull();
    expect(withoutReceipt === null ? "missing" : orderStages(withoutReceipt)).toBeNull();
  });

  it("never writes and never calls the chain", async () => {
    const { landed, api } = await setup();
    const before = landed.store.get(landed.order.id);
    api.get(landed.order.id);
    api.findBySignature(landed.order.signature ?? "");
    expect(landed.store.get(landed.order.id)).toBe(before);
    expect(landed.chain.calls).toEqual([]);
  });
});
