import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createMemoryOrderStore } from "./store";
import { orderStoreSuite, SUITE_TICKET_MS, storedOrder } from "./store-suite";

orderStoreSuite(
  "memory",
  (clock, { maxEntries }) => createMemoryOrderStore({ clock, maxEntries }),
  () => fixedClock(),
);

describe("createMemoryOrderStore", () => {
  it("refuses a bound that is not a positive integer", () => {
    const clock = fixedClock();
    expect(() => createMemoryOrderStore({ clock, maxEntries: 0 })).toThrow(RangeError);
    expect(() => createMemoryOrderStore({ clock, maxEntries: 1.5 })).toThrow(RangeError);
  });

  it("sweeps expired orders when a new one is written", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock, maxEntries: 2, ttlMs: 1_000 });
    store.put(storedOrder("o_order-0000000001", clock.now()));
    store.put(storedOrder("o_order-0000000002", clock.now()));
    clock.advance(1_000);
    store.put(storedOrder("o_order-0000000003", clock.now()));
    store.put(storedOrder("o_order-0000000004", clock.now()));
    expect(store.get("o_order-0000000003")).not.toBeNull();
    expect(store.get("o_order-0000000004")).not.toBeNull();
  });

  it("evicts expired and failed orders ahead of active built orders and landed receipts", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock, maxEntries: 4 });
    store.put(storedOrder("o_order-0000000001", clock.now(), "landed"));
    store.put(storedOrder("o_order-0000000002", clock.now(), "built"));
    store.put(storedOrder("o_order-0000000003", clock.now(), "failed"));
    store.put(storedOrder("o_order-0000000004", clock.now(), "expired"));

    store.put(storedOrder("o_order-0000000005", clock.now(), "built"));
    expect(store.get("o_order-0000000003")).toBeNull();
    expect(store.get("o_order-0000000001")).not.toBeNull();
    expect(store.get("o_order-0000000002")).not.toBeNull();

    store.put(storedOrder("o_order-0000000006", clock.now(), "built"));
    expect(store.get("o_order-0000000004")).toBeNull();
    expect(store.get("o_order-0000000001")).not.toBeNull();
    expect(store.get("o_order-0000000002")).not.toBeNull();
  });

  it("evicts built tickets past expiresAt ahead of unexpired built and landed orders", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock, maxEntries: 3 });
    store.put(storedOrder("o_order-0000000001", clock.now(), "landed"));
    store.put(storedOrder("o_order-0000000002", clock.now(), "built"));
    clock.advance(SUITE_TICKET_MS);
    store.put(storedOrder("o_order-0000000003", clock.now(), "built"));
    // o_order-0000000002's ticket expired while o_order-0000000003 is still active.
    store.put(storedOrder("o_order-0000000004", clock.now(), "built"));
    expect(store.get("o_order-0000000002")).toBeNull();
    expect(store.get("o_order-0000000001")).not.toBeNull();
    expect(store.get("o_order-0000000003")).not.toBeNull();
    expect(store.get("o_order-0000000004")).not.toBeNull();
  });

  it("protects unexpired landed orders ahead of unsigned built spam, and stays bounded", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock, maxEntries: 3 });
    store.put(storedOrder("o_order-0000000001", clock.now(), "landed"));
    store.put(storedOrder("o_order-0000000002", clock.now(), "built"));
    store.put(storedOrder("o_order-0000000003", clock.now(), "built"));
    store.put(storedOrder("o_order-0000000004", clock.now(), "built"));
    expect(store.get("o_order-0000000001")).not.toBeNull();
    expect(store.get("o_order-0000000002")).toBeNull();
    expect(store.get("o_order-0000000003")).not.toBeNull();
    expect(store.get("o_order-0000000004")).not.toBeNull();

    // When every non-in-flight order is landed, oldest landed is still evicted so puts succeed.
    const landedStore = createMemoryOrderStore({ clock, maxEntries: 2 });
    landedStore.put(storedOrder("o_order-0000000011", clock.now(), "landed"));
    landedStore.put(storedOrder("o_order-0000000012", clock.now(), "landed"));
    landedStore.put(storedOrder("o_order-0000000013", clock.now(), "built"));
    expect(landedStore.get("o_order-0000000011")).toBeNull();
    expect(landedStore.get("o_order-0000000012")).not.toBeNull();
    expect(landedStore.get("o_order-0000000013")).not.toBeNull();
  });
});
