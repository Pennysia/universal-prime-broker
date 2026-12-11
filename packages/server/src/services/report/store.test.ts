import { raw, unixMs } from "@upb/core/model/amount";
import type { FillRow } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { rowFor } from "./rows";
import { createMemoryReportStore, REPORT_TTL_MS, SWEEP_EVERY_MS } from "./store";
import { reportStoreSuite, storedReport } from "./store-suite";
import { SOL, USDC } from "./testing";
import { E18, observedPrice, pairReference, screenedSwap } from "./testing-rows";

reportStoreSuite(
  "memory",
  (clock, { maxEntries }) => createMemoryReportStore({ clock, maxEntries }),
  () => fixedClock(),
);

function rowWithFetchedAt(
  priceFetchedAt: number,
  buyUsdFetchedAt?: number,
  quoteMarketFetchedAt?: number,
): FillRow {
  const swap = screenedSwap(1, SOL, 10n ** 9n, USDC, 150n * 10n ** 6n);
  const ref = pairReference(SOL, USDC, 151n * E18, E18);
  const adjustedRef = {
    ...ref,
    price: { ...ref.price, fetchedAt: unixMs(priceFetchedAt) },
    buyUsd:
      ref.buyUsd === null
        ? null
        : { ...ref.buyUsd, fetchedAt: unixMs(buyUsdFetchedAt ?? priceFetchedAt) },
  };
  const stages =
    quoteMarketFetchedAt === undefined
      ? null
      : {
          quoteMarket: {
            ...observedPrice(SOL, "usd", 151n * E18, quoteMarketFetchedAt),
            fetchedAt: unixMs(quoteMarketFetchedAt),
          },
          quoted: raw(150_000_000n),
          builtMin: raw(149_000_000n),
          simulated: raw(150_000_000n),
        };
  return rowFor(swap, { reference: adjustedRef, unpricedReason: null }, [], stages);
}

describe("createMemoryReportStore", () => {
  it("refuses bounds that are not positive integers", () => {
    const clock = fixedClock();
    expect(() => createMemoryReportStore({ clock, maxEntries: 0 })).toThrow(RangeError);
    expect(() => createMemoryReportStore({ clock, maxEntries: 1.5 })).toThrow(RangeError);
    expect(() => createMemoryReportStore({ clock, sweepEveryMs: 0 })).toThrow(RangeError);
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

  it("runs a periodic sweep timer when timers are provided, and stop() clears it", () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const store = createMemoryReportStore({ clock, timers, ttlMs: 120_000 });
    store.put(storedReport("report-0000000001", clock.now()));
    expect(store.size()).toBe(1);
    timers.tick(SWEEP_EVERY_MS);
    expect(store.size()).toBe(1);
    timers.tick(SWEEP_EVERY_MS);
    // Evicted in the background without any get() or put().
    expect(store.size()).toBe(0);
    store.stop();
    expect(timers.pending()).toBe(0);
  });

  it("caps stored report expiry at 24 h from earliest CoinGecko fetchedAt", () => {
    const clock = fixedClock();
    const fetchedAt = clock.now();
    // Candle fetched at t=0, cached 23 h, then embedded in a report created at t=23 h.
    clock.advance(23 * 60 * 60_000);
    const store = createMemoryReportStore({ clock });
    const report = storedReport("report-0000000001", clock.now());
    report.view.rows = [rowWithFetchedAt(fetchedAt)];
    store.put(report);

    clock.advance(60 * 60_000 - 1);
    expect(store.get("report-0000000001")).not.toBeNull();
    // At t = 24 h from fetchedAt (only 1 h after report creation), the report expires.
    clock.advance(1);
    expect(store.get("report-0000000001")).toBeNull();
  });

  it("also caps expiry using buyUsd and quoteMarket fetchedAt", () => {
    const clock = fixedClock();
    const t0 = clock.now();
    clock.advance(20 * 60 * 60_000);
    const store = createMemoryReportStore({ clock });
    const r1 = storedReport("report-0000000001", clock.now());
    r1.view.rows = [rowWithFetchedAt(clock.now(), t0)];
    store.put(r1);
    const r2 = storedReport("report-0000000002", clock.now());
    r2.view.rows = [rowWithFetchedAt(clock.now(), clock.now(), t0)];
    store.put(r2);

    clock.advance(REPORT_TTL_MS - 20 * 60 * 60_000 - 1);
    expect(store.get("report-0000000001")).not.toBeNull();
    expect(store.get("report-0000000002")).not.toBeNull();
    clock.advance(1);
    expect(store.get("report-0000000001")).toBeNull();
    expect(store.get("report-0000000002")).toBeNull();
  });

  it("keeps reports alive for ttlMs when a cached candle is older than ttlMs but under 24 h", () => {
    const clock = fixedClock();
    const fetchedAt = clock.now();
    // Candle fetched 5 minutes earlier, then used in a store with a 2-minute report TTL.
    clock.advance(5 * 60_000);
    const store = createMemoryReportStore({ clock, ttlMs: 120_000 });
    store.put(storedReport("report-0000000001", clock.now()));
    const updated = store.update("report-0000000001", (r) => ({
      ...r,
      view: { ...r.view, rows: [rowWithFetchedAt(fetchedAt)] },
    }));
    expect(updated).not.toBeNull();
    clock.advance(120_000 - 1);
    expect(store.get("report-0000000001")).not.toBeNull();
    clock.advance(1);
    expect(store.get("report-0000000001")).toBeNull();
  });

  it("still enforces the 24 h fetchedAt ceiling when ttlMs is shorter than 24 h", () => {
    const clock = fixedClock();
    const fetchedAt = clock.now();
    // Candle fetched 23 h 59 m earlier: only 1 minute left before the 24 h CoinGecko cap.
    clock.advance(REPORT_TTL_MS - 60_000);
    const store = createMemoryReportStore({ clock, ttlMs: 120_000 });
    const report = storedReport("report-0000000001", clock.now());
    report.view.rows = [rowWithFetchedAt(fetchedAt)];
    store.put(report);
    clock.advance(60_000 - 1);
    expect(store.get("report-0000000001")).not.toBeNull();
    clock.advance(1);
    expect(store.get("report-0000000001")).toBeNull();
  });
});
