import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { encode } from "@upb/core/contract/codec";
import { ReportViewSchema } from "@upb/core/contract/report";
import { unixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { ReportStore } from "../../apis";
import { type JobEvent, MAX_WAITS_PER_FILL, startJob } from "./job";
import { createMemoryReportStore } from "./store";
import { mintOf, SOL, signatureOf, testRpc, USDC } from "./testing";
import {
  type CandleFailure,
  NOON,
  SWAPS,
  scenarioCoinGecko,
  scenarioRpc,
  scenarioSpec,
} from "./testing-job";
import { type JobSpec, queuedView } from "./view";

function setup(
  failCandles?: CandleFailure,
  rpcHandlers = scenarioRpc(),
  change: (spec: JobSpec) => JobSpec = (spec) => spec,
  wrap: { store?: (store: ReportStore) => ReportStore; fetch?: (fetch: FetchFn) => FetchFn } = {},
) {
  const clock = fixedClock(NOON + 60 * 60_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const rpc = fakeRpc(rpcHandlers);
  const coingecko = scenarioCoinGecko(clock, failCandles);
  const memory = createMemoryReportStore({ clock });
  const store = wrap.store?.(memory) ?? memory;
  const spec = change(scenarioSpec(clock.now()));
  store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
  const events: JobEvent[] = [];
  let onWaiting: (e: JobEvent) => void = () => {};
  const waiting = new Promise<JobEvent>((resolve) => {
    onWaiting = resolve;
  });
  const job = startJob(
    {
      rpc: testRpc(wrap.fetch?.(rpc.fetch) ?? rpc.fetch, { clock, log, timers }),
      coingecko,
      store,
      clock,
      timers,
      log,
    },
    spec,
    (e) => {
      events.push(e);
      if (e.kind === "waiting") onWaiting(e);
    },
  );
  const view = () => store.get(spec.reportId)?.view;
  return { clock, timers, log, coingecko, store, job, events, waiting, view };
}

describe("startJob", () => {
  it("discovers, screens and prices every swap, newest first, in order", async () => {
    const { job, events, view, log } = setup();
    await job.done;
    expect(events.map((e) => e.kind)).toEqual([
      "running",
      "discovered",
      "priced",
      "priced",
      "priced",
      "finished",
    ]);
    expect(events.at(-1)).toEqual({ kind: "finished", state: "done", error: null });
    const v = view();
    expect(v).toMatchObject({ state: "done", error: null, progress: { done: 3, total: 3 } });
    expect(v?.rows.map((r) => [r.signature, r.unpricedReason, r.cost.class])).toEqual([
      [signatureOf(1), null, "cost"],
      [signatureOf(2), null, "improvement"],
      [signatureOf(3), "unsupported_token", null],
    ]);
    expect(v?.rows[0]?.reference?.evidence.method).toBe("pair_1m");
    expect(v?.summary).toMatchObject({ priced: 2, unpriced: { unsupported_token: 1 } });
    expect(v?.progress.estimateCalls).toBeGreaterThan(0);
    expect(() => encode(ReportViewSchema, v as NonNullable<typeof v>)).not.toThrow();
    expect(log.events()).toContain("report.finished");
  });

  it("steps back from the wallet's own swaps even when they are over the swap limit", async () => {
    // Swaps 2 and 3 (20 s and 10 s past noon, both on SOL) lie in swap 1's reference window.
    // With a swap limit of 1 they get no row, but they are still the wallet's own trades: the
    // reference steps back to before the earliest of them.
    const { job, view } = setup(undefined, scenarioRpc(), (spec) => ({
      ...spec,
      limits: { ...spec.limits, maxSwaps: 1 },
    }));
    await job.done;
    const rows = view()?.rows ?? [];
    expect(rows.map((r) => r.signature)).toEqual([signatureOf(1)]);
    expect(rows[0]?.reference?.evidence.steppedBackFrom).toBe(signatureOf(3));
    expect(view()?.summary?.scanned.swaps).toBe(3);
  });

  it("counts no swap for one whose mint cannot be read; it has no row", async () => {
    // A fourth swap, oldest, into a mint with no account (closed, or not a mint at all).
    const closed = {
      n: 4,
      at: NOON + 5_000,
      sell: { mint: SOL, raw: 10n ** 8n },
      buy: { mint: mintOf(33), raw: 7n },
    };
    const { job, view } = setup(undefined, scenarioRpc([...SWAPS, closed]));
    await job.done;
    expect(view()?.rows.map((r) => r.signature)).toEqual([1, 2, 3].map(signatureOf));
    expect(view()?.summary?.scanned.swaps).toBe(3);
    expect(view()?.progress).toMatchObject({ done: 3, total: 3 });
  });

  it("waits for the budget and shows when the next price comes", async () => {
    let first = true;
    const fail: CandleFailure = () => {
      if (!first) return null;
      first = false;
      return { reason: "budget", retryAt: unixMs(NOON + 60 * 60_000 + 14_000) };
    };
    const { job, events, waiting, view, timers } = setup(fail);
    const event = await waiting;
    expect(event).toEqual({ kind: "waiting", nextPriceAt: NOON + 60 * 60_000 + 14_000 });
    expect(view()?.progress).toMatchObject({ done: 0, nextPriceAt: NOON + 60 * 60_000 + 14_000 });
    timers.tick(14_000);
    await job.done;
    expect(events.map((e) => e.kind)).toEqual([
      "running",
      "discovered",
      "waiting",
      "priced",
      "priced",
      "priced",
      "finished",
    ]);
    expect(view()).toMatchObject({ state: "done", progress: { done: 3, nextPriceAt: null } });
  });

  it("gives a row `budget` after MAX_WAITS_PER_FILL waits, then prices the rest", async () => {
    // The second swap's pair leg (USDC in SOL) is always refused, retry in a second.
    let now = () => 0;
    const fail: CandleFailure = (q) =>
      q.currency === "token" && q.token === USDC
        ? { reason: "budget", retryAt: unixMs(now() + 1_000) }
        : null;
    const { job, view, events, timers, clock } = setup(fail);
    now = () => clock.now();
    let finished = false;
    void job.done.then(() => {
      finished = true;
    });
    for (let i = 0; i < 500 && !finished; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      timers.tick(1_000);
    }
    expect(finished).toBe(true);
    expect(events.filter((e) => e.kind === "waiting")).toHaveLength(MAX_WAITS_PER_FILL);
    expect(view()).toMatchObject({ state: "done", progress: { done: 3, nextPriceAt: null } });
    expect(view()?.rows.map((r) => r.unpricedReason)).toEqual([
      null,
      "budget",
      "unsupported_token",
    ]);
  });

  it("stops when its report is evicted from the store", async () => {
    // The report is gone once the first priced row would be written.
    const evicting = (store: ReportStore): ReportStore => {
      let gone = false;
      return {
        ...store,
        get: (id) => (gone ? null : store.get(id)),
        update: (id, change) => {
          if (gone) return null;
          const probe = store.get(id);
          if (probe !== null && change(probe).view.rows.length > 0) {
            gone = true;
            return null;
          }
          return store.update(id, change);
        },
      };
    };
    const { job, events } = setup(undefined, scenarioRpc(), undefined, { store: evicting });
    await job.done;
    // The second swap is never priced.
    expect(events.map((e) => e.kind)).toEqual(["running", "discovered", "priced", "finished"]);
    expect(events.at(-1)).toMatchObject({ state: "failed" });
  });

  it("stops mid-run: no call after stop, priced rows kept", async () => {
    // The second swap's pair leg (USDC in SOL) is refused by the budget for a minute.
    const fail: CandleFailure = (q) =>
      q.currency === "token" && q.token === USDC
        ? { reason: "budget", retryAt: unixMs(NOON + 61 * 60_000) }
        : null;
    const { job, waiting, view, coingecko } = setup(fail);
    await waiting;
    const calls = coingecko.candleCalls.length;
    job.stop();
    await job.done;
    expect(coingecko.candleCalls).toHaveLength(calls);
    expect(view()).toMatchObject({
      state: "failed",
      error: "unavailable",
      progress: { done: 1, total: 3, nextPriceAt: null },
    });
    expect(view()?.rows.map((r) => r.signature)).toEqual([signatureOf(1)]);
  });

  it("stops during discovery: a read in flight is not awaited, no read starts after", async () => {
    // Every transaction read hangs (a paced or slow node).
    let reads = 0;
    const hangOnReads =
      (fetch: FetchFn): FetchFn =>
      async (input, init) => {
        const body = await new Request(input, init).text();
        if (!body.includes('"getTransaction"')) return fetch(input, init);
        reads += 1;
        return new Promise<Response>(() => {});
      };
    const { job, view, log, events } = setup(undefined, scenarioRpc(), undefined, {
      fetch: hangOnReads,
    });
    for (let i = 0; i < 50 && reads === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(reads).toBeGreaterThan(0);
    const started = reads;
    job.stop();
    await job.done;
    expect(reads).toBe(started);
    expect(view()).toMatchObject({ state: "failed", error: "unavailable", rows: [] });
    expect(events.map((e) => e.kind)).toEqual(["running", "finished"]);
    expect(log.events()).not.toContain("report.crash");
  });

  it("a 401 on second candles: the job finishes on minute candles and its summary says so", async () => {
    const seconds: CandleFailure = (q) =>
      q.timeframe === "second" ? { reason: "plan_error", retryAt: null } : null;
    const analyst = (spec: JobSpec): JobSpec => ({ ...spec, profile: PLAN_PROFILES.analyst });
    const { job, view, coingecko, log } = setup(seconds, scenarioRpc(), analyst);
    await job.done;
    expect(view()).toMatchObject({ state: "done", error: null });
    expect(view()?.summary?.methods).toEqual({ pair_1m: 2 });
    expect(coingecko.candleCalls.filter((q) => q.timeframe === "second")).toHaveLength(1);
    expect(log.events()).toContain("report.downgraded");
  });

  it("a plan error stops the job; rows not yet priced say plan_error, never no_candle", async () => {
    const { job, view, coingecko } = setup(() => ({ reason: "plan_error", retryAt: null }));
    await job.done;
    expect(view()).toMatchObject({ state: "failed", error: "plan_error" });
    expect(view()?.rows.map((r) => r.unpricedReason)).toEqual([
      "plan_error",
      "plan_error",
      "unsupported_token",
    ]);
    // Only the first fill's first leg was asked for.
    expect(coingecko.candleCalls).toHaveLength(1);
  });

  it("never rejects done when a row cannot be built; the report fails as internal", async () => {
    // A row that throws while the view is built (say a unit mismatch in its reference).
    const throwingRows = (store: ReportStore): ReportStore => ({
      ...store,
      update: (id, change) =>
        store.update(id, (r) => {
          const next = change(r);
          if (next.view.rows.length > 0) throw new RangeError("unit mismatch");
          return next;
        }),
    });
    const { job, view, log } = setup(undefined, scenarioRpc(), undefined, { store: throwingRows });
    await expect(job.done).resolves.toBeUndefined();
    expect(view()).toMatchObject({ state: "failed", error: "internal", rows: [] });
    expect(log.events()).toContain("report.crash");
    expect(log.events()).toContain("report.finished");
  });

  it("fails with the RPC's catalogue code when discovery cannot read the chain", async () => {
    const handlers = {
      ...scenarioRpc(),
      getSignaturesForAddress: () => {
        throw { code: -32_000, message: "node is behind" };
      },
    };
    const { job, view, log } = setup(undefined, handlers);
    await job.done;
    expect(view()).toMatchObject({ state: "failed", error: "upstream_unavailable", rows: [] });
    expect(log.entries.find((e) => e.event === "report.failed")?.fields).toMatchObject({
      error: "upstream_unavailable",
      reason: "rpc_error",
      upstreamCode: -32_000,
    });
  });

  it("retries discovery once after a rate limit", async () => {
    const base = scenarioRpc();
    let limited = 0;
    const handlers = {
      ...base,
      getSignaturesForAddress: (params: unknown[]) => {
        limited += 1;
        if (limited === 1) throw { code: 429, message: "Too many requests" };
        return base.getSignaturesForAddress(params);
      },
    };
    const { job, view, timers } = setup(undefined, handlers);
    let finished = false;
    void job.done.then(() => {
      finished = true;
    });
    for (let i = 0; i < 100 && !finished; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      timers.tick(1_000);
    }
    await job.done;
    expect(limited).toBe(2);
    expect(view()).toMatchObject({ state: "done", progress: { done: 3 } });
  });
});
