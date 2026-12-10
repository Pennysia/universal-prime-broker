/**
 * A keyless live report (read-only, no key, never signs): the real RPC client on the public
 * endpoint and the real CoinGecko client, keyless. The subject is found at run time: the fee
 * payers of recent Jupiter swaps, the first with at least ten successful transactions in the
 * last 48 h (one signatures call each, to spare the public RPC). The report then runs with a
 * 6-swap limit and a 30-signature scan (keyless GeckoTerminal allows about 3 report calls a
 * minute), and must give at least 3 rows priced with a method, an age and a band, a reason
 * on every unpriced row, and totals that are either null or made of rows (never zero-filled).
 * No CoinGecko value is stored or printed.
 */
import { createCoinGecko } from "@upb/coingecko/client";
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { secretUrl } from "@upb/config/secret";
import { encode } from "@upb/core/contract/codec";
import { ReportViewSchema } from "@upb/core/contract/report";
import { type UnixMs, unixMs, type Wallet, wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { TimerHandle } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import type { Address } from "@upb/solana/types";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { startJob } from "./job";
import { DAY_MS } from "./request";
import { createMemoryReportStore } from "./store";
import { queuedView } from "./view";

const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" as Address;
const MAX_SWAPS = 6;
const SCAN_CAP = 30;
/** Successful transactions in the window a subject needs (swaps are a subset). */
const MIN_ACTIVE = 10;

const clock = { now: (): UnixMs => unixMs(Date.now()) };

/** An RPC failure as "code/reason/node code", for the assertion message only. */
function failure(thrown: unknown): string {
  if (!(thrown instanceof ApiError)) return thrown instanceof Error ? thrown.name : "unknown";
  return `${thrown.code}/${String(thrown.detail?.["reason"])}/${String(thrown.detail?.["code"])}`;
}
const timers = {
  setTimeout: (fn: () => void, ms: number): TimerHandle => setTimeout(fn, ms),
  clearTimeout: (h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn: () => void, ms: number): TimerHandle => setInterval(fn, ms),
  clearInterval: (h: TimerHandle) => clearInterval(h as ReturnType<typeof setInterval>),
};

describe.skipIf(!live())("keyless report (live)", () => {
  it("prices at least 3 swaps of an active wallet with method, age and band", async () => {
    const log = captureLog();
    const rpc = createRpc({
      url: secretUrl("https://api.mainnet-beta.solana.com"),
      fetch,
      clock,
      log,
      timers,
    });
    const coingecko = createCoinGecko({ key: null, plan: "auto", fetch, clock, log, timers });
    await coingecko.start();
    try {
      const now = clock.now();
      const window = { from: unixMs(now - 2 * DAY_MS), to: now };

      // The subject: a recent Jupiter user with many successful transactions in the window.
      // One signatures call per candidate; the job reads the transactions itself.
      const recent = await rpc.getSignaturesForAddress(JUPITER, { limit: 20 });
      const txs = await rpc.getTransactions(
        recent
          .filter((s) => !s.failed)
          .slice(0, 3)
          .map((s) => s.signature),
      );
      const payers = [...new Set(txs.flatMap((tx) => (tx === null ? [] : [tx.feePayer])))];
      let subject: Wallet | null = null;
      const misses: string[] = [];
      for (const payer of payers) {
        try {
          const history = await rpc.getSignaturesForAddress(payer, { limit: SCAN_CAP });
          const active = history.filter(
            (s) => !s.failed && s.blockTime !== null && s.blockTime >= window.from,
          ).length;
          if (active >= MIN_ACTIVE) {
            subject = wallet(payer);
            break;
          }
          misses.push(`${active} recent`);
        } catch (thrown) {
          misses.push(failure(thrown));
        }
      }
      expect(subject, `no active Jupiter user: ${misses.join("; ")}`).not.toBeNull();
      if (subject === null) return;

      const store = createMemoryReportStore({ clock });
      const spec = {
        reportId: "live-report-000000000001",
        wallet: subject,
        profile: PLAN_PROFILES.keyless,
        limits: { maxSwaps: MAX_SWAPS, days: 2, scanCap: SCAN_CAP },
        window,
        estimateCalls: 4 * MAX_SWAPS,
      };
      store.put({ view: queuedView(spec, now), plan: "keyless", finishedAt: null });
      const job = startJob({ rpc, coingecko, store, clock, timers, log }, spec);
      await job.done;

      const view = store.get(spec.reportId)?.view;
      const failed = log.entries.find((e) => e.event === "report.failed")?.fields;
      expect(view?.state, `report ${view?.state}: ${JSON.stringify(failed ?? null)}`).toBe("done");
      if (view === undefined) return;
      expect(() => encode(ReportViewSchema, view)).not.toThrow();
      const priced = view.rows.filter(
        (r) =>
          r.reference !== null && r.reference.bandCentiBps !== null && r.unpricedReason === null,
      );
      const reasons = view.rows.map((r) => r.unpricedReason ?? "priced").join(", ");
      expect(priced.length, `priced ${priced.length}: ${reasons}`).toBeGreaterThanOrEqual(3);
      for (const row of priced) {
        const method = row.reference?.evidence.method;
        expect(["pair_1m", "usd_1m", "prior_trade"]).toContain(method);
        expect(row.reference?.ageUpperS).toBeGreaterThan(0);
        expect(row.reference?.ageUpperS).toBeLessThanOrEqual(method === "prior_trade" ? 601 : 180);
        expect(row.reference?.bandCentiBps ?? 0n).toBeGreaterThan(0n);
        expect(row.cost.vsMarketCentiBps).not.toBeNull();
      }
      for (const row of view.rows) {
        if (row.reference === null) expect(row.unpricedReason).not.toBeNull();
      }
      const summary = view.summary;
      expect(summary?.priced).toBe(
        view.rows.length - Object.values(summary?.unpriced ?? {}).reduce((a, b) => a + (b ?? 0), 0),
      );
      for (const total of [summary?.cost, summary?.improvement, summary?.net, summary?.noise]) {
        if (total !== null && total !== undefined) expect(total.rows).toBeGreaterThan(0);
      }
    } finally {
      await coingecko.stop();
    }
  }, 600_000);
});
