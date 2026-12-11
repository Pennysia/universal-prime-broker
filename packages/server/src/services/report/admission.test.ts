import { parseConfig } from "@upb/config/parse";
import { unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { jsonPost, TEST_ORIGIN } from "../../http/testing";
import {
  CLIENT_REPORTS_PER_HOUR,
  createAdmission,
  JOB_CONCURRENCY,
  REPORTS_PER_HOUR,
} from "./admission";
import { JOB_TIMEOUT_MS, startJob } from "./job";
import { reportModule } from "./module";
import { createPendingRepricer, createRepriceLimiter } from "./pending";
import { createMemoryReportStore } from "./store";
import { SOL, testRpc, USDC, WALLET } from "./testing";
import {
  type CandleFailure,
  NOON,
  scenarioCoinGecko,
  scenarioRpc,
  scenarioSpec,
} from "./testing-job";
import { queuedView } from "./view";

const HOUR_MS = 3_600_000;

describe("createAdmission", () => {
  it("caps Analyst at 60 new reports per rolling hour", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    expect(REPORTS_PER_HOUR.analyst).toBe(60);
    for (let i = 0; i < 60; i += 1) {
      expect(admission.admit("analyst", 0)).toEqual({ ok: true });
      clock.advance(1_000);
    }
    expect(admission.admit("analyst", 0)).toEqual({
      ok: false,
      scope: "hourly",
      retryAfterS: 3_600 - 60,
    });
    clock.advance(HOUR_MS - 60_000 - 1);
    expect(admission.admit("analyst", 0)).toEqual({
      ok: false,
      scope: "hourly",
      retryAfterS: 1,
    });
    clock.advance(1);
    expect(admission.admit("analyst", 0)).toEqual({ ok: true });
  });

  it("enforces a per-client hourly limit without blocking other clients", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.keyless; i += 1) {
      expect(admission.admit("keyless", 0, "client-a")).toEqual({ ok: true });
      clock.advance(10_000);
    }
    expect(admission.admit("keyless", 0, "client-a")).toEqual({
      ok: false,
      scope: "client_hourly",
      retryAfterS: 3_600 - CLIENT_REPORTS_PER_HOUR.keyless * 10,
    });
    // Another client can still use the remaining global hourly quota.
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.keyless; i += 1) {
      expect(admission.admit("keyless", 0, "client-b")).toEqual({ ok: true });
    }
    // Global 10/h cap is now reached for a third client too.
    expect(admission.admit("keyless", 0, "client-c")).toMatchObject({
      ok: false,
      scope: "hourly",
    });
    // Once client-a's oldest entry ages out, client-a is admitted again.
    clock.advance(HOUR_MS - CLIENT_REPORTS_PER_HOUR.keyless * 10_000);
    expect(admission.admit("keyless", 0, "client-a")).toEqual({ ok: true });
  });

  it("enforces per-client hourly cap on Analyst and never charges refused attempts", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    expect(admission.admit("analyst", JOB_CONCURRENCY.analyst, "client-a")).toEqual({
      ok: false,
      scope: "concurrency",
      retryAfterS: 30,
    });
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.analyst; i += 1) {
      expect(admission.admit("analyst", 0, "client-a")).toEqual({ ok: true });
    }
    expect(admission.admit("analyst", 0, "client-a")).toMatchObject({
      ok: false,
      scope: "client_hourly",
    });
    expect(admission.admit("analyst", 0, "client-b")).toEqual({ ok: true });
  });
});

describe("report job bounds and state release", () => {
  it("enforces the per-report CoinGecko call cap and marks remaining swaps budget", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const coingecko = scenarioCoinGecko(clock);
    const store = createMemoryReportStore({ clock });
    const spec = scenarioSpec(clock.now());
    store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
    const job = startJob(
      {
        rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
        coingecko,
        store,
        clock,
        timers,
        log,
        maxCgCalls: 2,
      },
      spec,
    );
    await job.done;
    const view = store.get(spec.reportId)?.view;
    expect(view?.state).toBe("done");
    expect(view?.rows.map((r) => r.unpricedReason)).toContain("budget");
    // Total calls never exceeded maxCgCalls.
    expect(coingecko.candleCalls.length).toBeLessThanOrEqual(2);
    // Zero pending rows remain, so PricingState is released immediately.
    expect(job.state()).toBeNull();
    expect(timers.pending()).toBe(0);
  });

  it("aborts a stalled job with deadline_exceeded at JOB_TIMEOUT_MS", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const fail: CandleFailure = (q) =>
      q.currency === "token" && q.token === USDC
        ? { reason: "budget", retryAt: unixMs(clock.now() + 60_000) }
        : null;
    const coingecko = scenarioCoinGecko(clock, fail);
    const store = createMemoryReportStore({ clock });
    const spec = scenarioSpec(clock.now());
    store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
    const job = startJob(
      {
        rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
        coingecko,
        store,
        clock,
        timers,
        log,
      },
      spec,
    );
    for (
      let i = 0;
      i < 50 && store.get(spec.reportId)?.view.progress.nextPriceAt === null;
      i += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    timers.tick(JOB_TIMEOUT_MS);
    await job.done;
    const view = store.get(spec.reportId)?.view;
    expect(view).toMatchObject({ state: "failed", error: "deadline_exceeded" });
    expect(view?.rows).toHaveLength(1);
    expect(job.state()).toBeNull();
    expect(timers.pending()).toBe(0);
  });

  it("issues no follow-up CoinGecko calls when an in-flight call settles after job stop", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const coingecko = scenarioCoinGecko(clock);
    const origPools = coingecko.tokenPools;
    let poolCalls = 0;
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    coingecko.tokenPools = async (mint, p) => {
      poolCalls += 1;
      if (poolCalls === 1) await firstGate;
      return origPools(mint, p);
    };
    const store = createMemoryReportStore({ clock });
    const spec = scenarioSpec(clock.now());
    store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
    const job = startJob(
      {
        rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
        coingecko,
        store,
        clock,
        timers,
        log,
      },
      spec,
    );
    for (let i = 0; i < 50 && poolCalls === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(poolCalls).toBe(1);
    job.stop();
    await job.done;

    // Settling the abandoned tokenPools(sell) call must not trigger tokenPools(buy) or candles.
    releaseFirst();
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(poolCalls).toBe(1);
    expect(coingecko.candleCalls).toHaveLength(0);
    expect(timers.pending()).toBe(0);
  });
});

describe("PendingRepricer bounded concurrency and stop()", () => {
  const NOW = NOON + 60 * 60_000;
  const RECENT_SWAP = {
    n: 1,
    at: NOW - 30_000,
    sell: { mint: SOL, raw: 10n ** 9n },
    buy: { mint: USDC, raw: 150n * 10n ** 6n },
  };

  async function makePending(reportId: string, limiter: ReturnType<typeof createRepriceLimiter>) {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const coingecko = scenarioCoinGecko(clock);
    const store = createMemoryReportStore({ clock });
    const spec = scenarioSpec(clock.now(), reportId);
    store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
    const job = startJob(
      {
        rpc: testRpc(fakeRpc(scenarioRpc([RECENT_SWAP])).fetch, { clock, log, timers }),
        coingecko,
        store,
        clock,
        timers,
        log,
      },
      spec,
    );
    await job.done;
    const repricer = createPendingRepricer({ store, clock, log, limiter }, job);
    return { clock, coingecko, store, job, repricer };
  }

  it("bounds concurrent pokes via RepriceLimiter and releases PricingState when done", async () => {
    const limiter = createRepriceLimiter(1);
    const a = await makePending("report-pending-000001", limiter);
    const b = await makePending("report-pending-000002", limiter);
    const dueAt = Math.max(a.job.state()?.retryAt[0] ?? 0, b.job.state()?.retryAt[0] ?? 0);
    a.clock.set(dueAt);
    b.clock.set(dueAt);

    let releaseA: () => void = () => {};
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const origCandles = a.coingecko.candles;
    a.coingecko.candles = async (q, p) => {
      await gateA;
      return origCandles(q, p);
    };

    const flightA = a.repricer.poke();
    expect(flightA).not.toBeNull();
    expect(limiter.active()).toBe(1);
    // Second report is skipped while the concurrency slot is busy.
    expect(b.repricer.poke()).toBeNull();

    releaseA();
    await flightA;
    expect(limiter.active()).toBe(0);
    // No pending rows left on A: its PricingState is released.
    expect(a.job.state()).toBeNull();

    // Now B acquires the freed slot and finishes.
    const flightB = b.repricer.poke();
    expect(flightB).not.toBeNull();
    await flightB;
    expect(b.job.state()).toBeNull();
  });

  it("aborts and awaits an active PendingRepricer during reportModule.stop()", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const coingecko = scenarioCoinGecko(clock);
    const origCandles = coingecko.candles;
    let blockReprice = false;
    let repriceStarted = false;
    coingecko.candles = async (q, p) => {
      if (blockReprice) {
        repriceStarted = true;
        return new Promise(() => {});
      }
      return origCandles(q, p);
    };
    const app = await createApp(
      parseConfig({ NODE_ENV: "test" }),
      {
        clock,
        fetch: fixtureFetch({}).fetch,
        log,
        random: (n) => new Uint8Array(n).fill(7),
        timers,
      },
      {
        rpc: testRpc(fakeRpc(scenarioRpc([RECENT_SWAP])).fetch, { clock, log, timers }),
        coingecko,
        reportStore: createMemoryReportStore({ clock }),
        modules: [reportModule],
      },
    );
    await app.start();
    const created = (await (
      await app.fetch(jsonPost("/api/v1/reports", { wallet: WALLET }), { peer: "198.51.100.30" })
    ).json()) as { reportId: string };
    const fetchView = async () =>
      (await (
        await app.fetch(new Request(`${TEST_ORIGIN}/api/v1/reports/${created.reportId}`), {
          peer: "198.51.100.30",
        })
      ).json()) as { state: string };
    for (let i = 0; i < 100 && (await fetchView()).state !== "done"; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    blockReprice = true;
    clock.advance(INDEX_LAG_MS + 60_000);
    await fetchView();
    for (let i = 0; i < 20 && !repriceStarted; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(repriceStarted).toBe(true);
    // stop() must abort the hung repricer immediately and clear all timers.
    await app.stop();
    expect(timers.pending()).toBe(0);
  });

  it("issues no follow-up CoinGecko calls when an in-flight reprice call settles after stop()", async () => {
    const limiter = createRepriceLimiter(1);
    const pending = await makePending("report-pending-000003", limiter);
    pending.clock.set(pending.job.state()?.retryAt[0] ?? NOW + INDEX_LAG_MS);

    const origPools = pending.coingecko.tokenPools;
    let poolCalls = 0;
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const candlesBefore = pending.coingecko.candleCalls.length;
    pending.coingecko.tokenPools = async (mint, p) => {
      poolCalls += 1;
      if (poolCalls === 1) await firstGate;
      return origPools(mint, p);
    };

    const flight = pending.repricer.poke();
    expect(flight).not.toBeNull();
    for (let i = 0; i < 20 && poolCalls === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(poolCalls).toBe(1);

    // Stopping only the repricer (without job.stop()) must still block follow-up calls.
    await pending.repricer.stop();
    releaseFirst();
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(poolCalls).toBe(1);
    expect(pending.coingecko.candleCalls.length).toBe(candlesBefore);
  });
});
