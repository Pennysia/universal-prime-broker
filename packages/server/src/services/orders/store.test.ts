import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createMemoryOrderStore } from "./store";
import { orderStoreSuite, storedOrder } from "./store-suite";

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
});
