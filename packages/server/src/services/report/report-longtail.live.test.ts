/**
 * A keyless live report on a long-tail wallet (read-only, no key, never signs). The subject is
 * found at run time: a recent trader in a pool GeckoTerminal lists as new and that is at least
 * 30 minutes old (where minute candles are often too quiet and the prior-trade fallback
 * matters). The report runs on the public RPC with a 4-swap limit and must finish with a
 * reference or a reason on every row, and totals that are null or made of rows (never
 * zero-filled). Methods and reasons are annotated; no CoinGecko value is stored or printed.
 */
import { createCoinGecko } from "@upb/coingecko/client";
import { parseTrades } from "@upb/coingecko/endpoints/trades";
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { secretUrl } from "@upb/config/secret";
import { encode } from "@upb/core/contract/codec";
import { ReportViewSchema } from "@upb/core/contract/report";
import { isAddress, type UnixMs, unixMs, type Wallet, wallet } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { TimerHandle } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { startJob } from "./job";
import { DAY_MS } from "./request";
import { createMemoryReportStore } from "./store";
import { queuedView } from "./view";

const GT = "https://api.geckoterminal.com/api/v2/networks/solana";
const MAX_SWAPS = 4;
const SCAN_CAP = 50;
const POOLS_TRIED = 5;

const clock = { now: (): UnixMs => unixMs(Date.now()) };
const timers = {
  setTimeout: (fn: () => void, ms: number): TimerHandle => setTimeout(fn, ms),
  clearTimeout: (h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn: () => void, ms: number): TimerHandle => setInterval(fn, ms),
  clearInterval: (h: TimerHandle) => clearInterval(h as ReturnType<typeof setInterval>),
};

/** Keyless GeckoTerminal answers 429 when the IP is busy: wait and try again, three times. */
const RETRY_WAIT_MS = 20_000;
/** A pool this old has had time to trade outside the index lag. */
const MIN_POOL_AGE_MS = 30 * 60_000;
async function json(url: string): Promise<{ body: unknown; status: number }> {
  let status = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { redirect: "error" });
    status = response.status;
    if (response.ok) return { body: await response.json(), status };
    if (status !== 429) break;
    await new Promise<void>((resolve) => timers.setTimeout(resolve, RETRY_WAIT_MS));
  }
  return { body: null, status };
}

/**
 * A trader in one of the newest pools that is at least 30 minutes old, whose trade is already
 * final (outside the index lag). `why` lists what each step saw, for the failure message.
 */
async function longTailTrader(now: number): Promise<{ subject: Wallet | null; why: string }> {
  const listing = await json(`${GT}/new_pools?page=1`);
  const data = (listing.body as { data?: { attributes?: Record<string, unknown> }[] } | null)?.data;
  const notes = [`new_pools ${listing.status}: ${data?.length ?? 0} pools`];
  const pools = (data ?? [])
    .filter((p) => {
      const created = Date.parse(String(p.attributes?.["pool_created_at"] ?? ""));
      return Number.isFinite(created) && now - created >= MIN_POOL_AGE_MS;
    })
    .map((p) => p.attributes?.["address"])
    .filter((a): a is string => typeof a === "string" && isAddress(a))
    .slice(0, POOLS_TRIED);
  notes.push(`${pools.length} old enough`);
  for (const pool of pools) {
    const answer = await json(`${GT}/pools/${pool}/trades`);
    const trades = parseTrades(answer.body);
    const final = (trades ?? []).filter((t) => now - t.at >= INDEX_LAG_MS && isAddress(t.sender));
    notes.push(
      `trades ${answer.status}: ${trades === null ? "unreadable" : trades.length}, ${final.length} final`,
    );
    const newest = final.at(-1);
    if (newest !== undefined) return { subject: wallet(newest.sender), why: "found" };
  }
  return { subject: null, why: notes.join("; ") };
}

describe.skipIf(!live())("keyless long-tail report (live)", () => {
  it("gives every row a reference or a reason, and never zero-filled totals", async ({
    annotate,
  }) => {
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
      const { subject, why } = await longTailTrader(now);
      expect(subject, why).not.toBeNull();
      if (subject === null) return;

      const store = createMemoryReportStore({ clock });
      const spec = {
        reportId: "live-longtail-0000000001",
        wallet: subject,
        profile: PLAN_PROFILES.keyless,
        limits: { maxSwaps: MAX_SWAPS, days: 2, scanCap: SCAN_CAP },
        window: { from: unixMs(now - 2 * DAY_MS), to: now },
        estimateCalls: 5 * MAX_SWAPS,
      };
      store.put({ view: queuedView(spec, now), plan: "keyless", finishedAt: null });
      const job = startJob({ rpc, coingecko, store, clock, timers, log }, spec);
      await job.done;

      const view = store.get(spec.reportId)?.view;
      const failed = log.entries.find((e) => e.event === "report.failed")?.fields;
      expect(view?.state, `report ${view?.state}: ${JSON.stringify(failed ?? null)}`).toBe("done");
      if (view === undefined) return;
      expect(() => encode(ReportViewSchema, view)).not.toThrow();
      await annotate(
        `rows: ${view.rows
          .map((r) => r.reference?.evidence.method ?? r.unpricedReason ?? "?")
          .join(", ")}`,
      );
      expect(view.rows.length).toBeGreaterThan(0);
      for (const row of view.rows) {
        expect(row.reference !== null || row.unpricedReason !== null).toBe(true);
        if (row.reference?.bandCentiBps !== null && row.reference !== null) {
          expect(row.reference.bandCentiBps ?? 0n).toBeGreaterThan(0n);
        }
      }
      const summary = view.summary;
      expect(summary).not.toBeNull();
      const unpriced = Object.values(summary?.unpriced ?? {}).reduce((a, b) => a + (b ?? 0), 0);
      expect((summary?.priced ?? 0) + unpriced).toBe(view.rows.length);
      for (const total of [
        summary?.cost,
        summary?.improvement,
        summary?.net,
        summary?.noise,
        summary?.fees,
        summary?.bandWorstCase,
      ]) {
        if (total !== null && total !== undefined) expect(total.rows).toBeGreaterThan(0);
      }
      if (summary?.priced === 0) {
        expect([summary.cost, summary.improvement, summary.net, summary.noise]).toEqual([
          null,
          null,
          null,
          null,
        ]);
      }
    } finally {
      await coingecko.stop();
    }
  }, 600_000);
});
