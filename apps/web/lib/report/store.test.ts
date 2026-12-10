import { decode } from "@upb/core/contract/codec";
import { ClientError } from "@upb/core/contract/errors";
import { REPORT_VIEW_EXAMPLE } from "@upb/core/contract/examples/report";
import { ReportViewSchema } from "@upb/core/contract/report";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ReportState, ReportView } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { backoff, createReportStore, nextDelay, POLL } from "./store";
import { unpricedRow } from "./testing";

function view(state: ReportState, nextPriceAt: number | null = null): ReportView {
  const decoded = decode(ReportViewSchema, JSON.stringify(REPORT_VIEW_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return {
    ...decoded.value,
    state,
    progress: { ...decoded.value.progress, nextPriceAt: nextPriceAt as UnixMs | null },
  };
}

type Answer = ReportView | Error;

/** A load that answers from a script, one entry per call, and records each signal. */
function scripted(answers: Answer[]) {
  const signals: AbortSignal[] = [];
  const load = (_id: string, signal: AbortSignal) => {
    signals.push(signal);
    const next = answers.shift();
    if (next === undefined) return new Promise<ReportView>(() => {});
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { load, signals };
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

function setup(answers: Answer[]) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const { load, signals } = scripted(answers);
  const store = createReportStore("r1", { load, clock, timers });
  return { clock, timers, store, signals };
}

describe("nextDelay and backoff", () => {
  const now = 1_000_000 as UnixMs;
  it("polls at the interval, waits for the budget, and never longer than the cap", () => {
    expect(nextDelay(view("running"), now)).toBe(POLL.intervalMs);
    expect(nextDelay(view("running", now + 500), now)).toBe(POLL.intervalMs);
    expect(nextDelay(view("running", now + 14_000), now)).toBe(14_000);
    expect(nextDelay(view("running", now + 600_000), now)).toBe(POLL.maxWaitMs);
  });

  it("backs off 2, 4, 8, 16, then 30 s", () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(backoff)).toEqual([2e3, 4e3, 8e3, 16e3, 30e3, 30e3, 30e3]);
  });
});

describe("createReportStore", () => {
  it("polls while running and stops when the job is done", async () => {
    const { store, timers } = setup([view("queued"), view("running"), view("done")]);
    store.start();
    await settle();
    expect(store.get()).toMatchObject({ phase: "polling", failures: 0 });
    expect(store.get().view?.state).toBe("queued");

    timers.tick(POLL.intervalMs);
    await settle();
    expect(store.get().view?.state).toBe("running");

    timers.tick(POLL.intervalMs);
    await settle();
    expect(store.get()).toMatchObject({ phase: "done", nextPollAt: null });
    expect(timers.pending()).toBe(0);
  });

  it("keeps polling a finished report slowly while a row is pending, then stops", async () => {
    const done = view("done");
    const base = done.rows[0];
    if (base === undefined) throw new Error("example has no rows");
    const pending: ReportView = { ...done, rows: [unpricedRow(base, "sig-pending", "pending")] };
    const { store, timers, signals } = setup([pending, pending, done]);
    store.start();
    await settle();
    expect(store.get()).toMatchObject({ phase: "done", error: null });
    expect(store.get().nextPollAt).not.toBeNull();
    expect(timers.pending()).toBe(1);

    timers.tick(POLL.pendingMs - 1);
    await settle();
    expect(signals).toHaveLength(1);
    timers.tick(1);
    await settle();
    expect(signals).toHaveLength(2);

    timers.tick(POLL.pendingMs);
    await settle();
    expect(store.get()).toMatchObject({ phase: "done", nextPollAt: null });
    expect(store.get().view?.rows[0]?.unpricedReason).toBeNull();
    expect(timers.pending()).toBe(0);
  });

  it("keeps a finished report done through errors while a row is pending", async () => {
    const done = view("done");
    const base = done.rows[0];
    if (base === undefined) throw new Error("example has no rows");
    const pending: ReportView = { ...done, rows: [unpricedRow(base, "sig-pending", "pending")] };
    const { store, timers } = setup([pending, new ClientError("unreachable", null)]);
    store.start();
    await settle();
    timers.tick(POLL.pendingMs);
    await settle();
    expect(store.get()).toMatchObject({ phase: "done", error: "unreachable", failures: 1 });
    expect(timers.pending()).toBe(1);
    store.stop();
  });

  it("waits until the budget frees before the next poll", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const freeAt = clock.now() + 14_000;
    const signals: AbortSignal[] = [];
    const store = createReportStore("r1", {
      load: (_id, signal) => {
        signals.push(signal);
        return Promise.resolve(view("running", freeAt));
      },
      clock,
      timers,
    });
    store.start();
    await settle();
    expect(store.get().nextPollAt).toBe(freeAt);
    timers.tick(13_999);
    await settle();
    expect(signals).toHaveLength(1);
    timers.tick(1);
    await settle();
    expect(signals).toHaveLength(2);
    store.stop();
  });

  it("backs off on retryable errors, keeps the rows, and recovers", async () => {
    const limited = new ApiError("rate_limited", "Too many requests.");
    const { store, timers } = setup([view("running"), limited, limited, view("done")]);
    store.start();
    await settle();
    timers.tick(POLL.intervalMs);
    await settle();
    expect(store.get()).toMatchObject({ error: "rate_limited", failures: 1, phase: "polling" });
    expect(store.get().view?.state).toBe("running");

    timers.tick(backoff(1));
    await settle();
    expect(store.get()).toMatchObject({ failures: 2 });

    timers.tick(backoff(2) - 1);
    await settle();
    expect(store.get().failures).toBe(2);
    timers.tick(1);
    await settle();
    expect(store.get()).toMatchObject({ phase: "done", error: null, failures: 0 });
  });

  it("stops at once on an error retrying cannot fix", async () => {
    const { store, timers } = setup([new ApiError("not_found", "Not found.")]);
    store.start();
    await settle();
    expect(store.get()).toMatchObject({ phase: "stopped", error: "not_found", view: null });
    expect(timers.pending()).toBe(0);
  });

  it("stops after too many failures in a row", async () => {
    const down = Array.from(
      { length: POLL.maxFailures },
      () => new ClientError("unreachable", null),
    );
    const { store, timers } = setup(down);
    store.start();
    for (let i = 0; i < POLL.maxFailures; i += 1) {
      await settle();
      timers.tick(POLL.maxWaitMs);
    }
    await settle();
    expect(store.get()).toMatchObject({ phase: "stopped", error: "unreachable" });
    expect(store.get().failures).toBe(POLL.maxFailures);
  });

  it("stop() aborts the request in flight and cancels the timer; start() resumes", async () => {
    const { store, timers, signals } = setup([view("running")]);
    store.start();
    await settle();
    expect(timers.pending()).toBe(1);
    store.stop();
    expect(timers.pending()).toBe(0);

    store.start();
    expect(signals).toHaveLength(2);
    store.stop();
    expect(signals[1]?.aborted).toBe(true);
    await settle();
    expect(store.get().phase).toBe("polling");
  });

  it("notifies subscribers on each change", async () => {
    const { store } = setup([view("done")]);
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.start();
    await settle();
    expect(calls).toBe(1);
    unsubscribe();
  });
});
