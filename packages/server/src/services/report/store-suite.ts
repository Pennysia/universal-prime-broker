/**
 * The ReportStore conformance suite (design 2.4): every implementation (memory now, SQL later)
 * runs it from its own test file. Imported only from *.test.ts; the caller passes the clock,
 * since non-test files may not import @upb/testkit.
 */
import { type UnixMs, unixMs, type Wallet, wallet } from "@upb/core/model/amount";
import type { PlanId, ReportState } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import type { ReportStore, StoredReport } from "../../apis";
import { REPORT_TTL_MS, REUSE_MS } from "./store";

export interface SuiteClock extends Clock {
  advance(ms: number): UnixMs;
}

export const WALLET_A = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
export const WALLET_B = wallet("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");

export function storedReport(
  id: string,
  at: UnixMs,
  options: {
    wallet?: Wallet;
    plan?: PlanId;
    state?: ReportState;
    finishedAt?: UnixMs | null;
  } = {},
): StoredReport {
  const plan = options.plan ?? "keyless";
  const state = options.state ?? "done";
  return {
    plan,
    finishedAt:
      options.finishedAt === undefined ? (state === "done" ? at : null) : options.finishedAt,
    view: {
      reportId: id,
      wallet: options.wallet ?? WALLET_A,
      plan,
      state,
      progress: { done: 0, total: null, estimateCalls: 0, nextPriceAt: null },
      rows: [],
      summary: null,
      error: null,
      createdAt: at,
    },
  };
}

const ID = (n: number) => `report-${String(n).padStart(10, "0")}`;

/** Runs the shared behaviour every ReportStore must have. */
export function reportStoreSuite(
  name: string,
  make: (clock: SuiteClock, limits: { maxEntries: number }) => ReportStore,
  newClock: () => SuiteClock,
): void {
  describe(`ReportStore conformance: ${name}`, () => {
    const setup = (maxEntries = 100) => {
      const clock = newClock();
      return { clock, store: make(clock, { maxEntries }) };
    };

    it("puts, gets and misses", () => {
      const { clock, store } = setup();
      const report = storedReport(ID(1), clock.now());
      store.put(report);
      expect(store.get(ID(1))).toEqual(report);
      expect(store.get(ID(2))).toBeNull();
    });

    it("updates in place and returns null for an unknown id", () => {
      const { clock, store } = setup();
      store.put(storedReport(ID(1), clock.now(), { state: "running" }));
      const next = store.update(ID(1), (r) => ({ ...r, view: { ...r.view, state: "done" } }));
      expect(next?.view.state).toBe("done");
      expect(store.get(ID(1))?.view.state).toBe("done");
      expect(store.update(ID(2), (r) => r)).toBeNull();
    });

    it("refuses an update that changes the id", () => {
      const { clock, store } = setup();
      store.put(storedReport(ID(1), clock.now()));
      expect(() =>
        store.update(ID(1), (r) => ({ ...r, view: { ...r.view, reportId: ID(2) } })),
      ).toThrow();
      expect(store.get(ID(2))).toBeNull();
    });

    it("forgets a report after 24 hours", () => {
      const { clock, store } = setup();
      store.put(storedReport(ID(1), clock.now()));
      clock.advance(REPORT_TTL_MS - 1);
      expect(store.get(ID(1))).not.toBeNull();
      clock.advance(1);
      expect(store.get(ID(1))).toBeNull();
      expect(store.update(ID(1), (r) => r)).toBeNull();
    });

    it("stays bounded, dropping the oldest report first", () => {
      const { clock, store } = setup(3);
      for (let i = 1; i <= 4; i += 1) {
        store.put(storedReport(ID(i), clock.now()));
        clock.advance(1);
      }
      expect(store.get(ID(1))).toBeNull();
      expect([2, 3, 4].map((i) => store.get(ID(i))?.view.reportId)).toEqual([ID(2), ID(3), ID(4)]);
      // Writing an existing report again never evicts another one.
      store.put(storedReport(ID(2), clock.now()));
      expect(store.get(ID(3))).not.toBeNull();
    });

    it("reuses only a finished report for the same wallet and plan, within the window", () => {
      const { clock, store } = setup();
      const t0 = clock.now();
      store.put(storedReport(ID(1), t0, { state: "done" }));
      store.put(storedReport(ID(2), t0, { state: "running" }));
      store.put(storedReport(ID(3), t0, { state: "failed", finishedAt: t0 }));
      store.put(storedReport(ID(4), t0, { wallet: WALLET_B }));
      store.put(storedReport(ID(5), t0, { plan: "demo" }));
      const at = (ms: number) => unixMs(t0 + ms);
      expect(store.findRecent(WALLET_A, "keyless", at(0), REUSE_MS)?.view.reportId).toBe(ID(1));
      expect(store.findRecent(WALLET_A, "keyless", at(REUSE_MS), REUSE_MS)).not.toBeNull();
      expect(store.findRecent(WALLET_A, "keyless", at(REUSE_MS + 1), REUSE_MS)).toBeNull();
      expect(store.findRecent(WALLET_A, "demo", at(0), REUSE_MS)?.view.reportId).toBe(ID(5));
      expect(store.findRecent(WALLET_B, "demo", at(0), REUSE_MS)).toBeNull();
    });

    it("prefers the newest finished report", () => {
      const { clock, store } = setup();
      const t0 = clock.now();
      store.put(storedReport(ID(1), t0));
      store.put(storedReport(ID(2), unixMs(t0 + 1_000)));
      clock.advance(2_000);
      const found = store.findRecent(WALLET_A, "keyless", clock.now(), REUSE_MS);
      expect(found?.view.reportId).toBe(ID(2));
    });
  });
}
