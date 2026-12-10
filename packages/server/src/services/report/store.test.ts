import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createMemoryReportStore } from "./store";
import { reportStoreSuite, storedReport } from "./store-suite";

reportStoreSuite(
  "memory",
  (clock, { maxEntries }) => createMemoryReportStore({ clock, maxEntries }),
  () => fixedClock(),
);

describe("createMemoryReportStore", () => {
  it("refuses a bound that is not a positive integer", () => {
    const clock = fixedClock();
    expect(() => createMemoryReportStore({ clock, maxEntries: 0 })).toThrow(RangeError);
    expect(() => createMemoryReportStore({ clock, maxEntries: 1.5 })).toThrow(RangeError);
  });

  it("sweeps expired reports when a new one is written", () => {
    const clock = fixedClock();
    const store = createMemoryReportStore({ clock, maxEntries: 2, ttlMs: 1_000 });
    store.put(storedReport("report-0000000001", clock.now()));
    store.put(storedReport("report-0000000002", clock.now()));
    clock.advance(1_000);
    store.put(storedReport("report-0000000003", clock.now()));
    store.put(storedReport("report-0000000004", clock.now()));
    expect(store.get("report-0000000003")).not.toBeNull();
    expect(store.get("report-0000000004")).not.toBeNull();
  });
});
