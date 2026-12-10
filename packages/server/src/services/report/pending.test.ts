import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { startJob } from "./job";
import { createPendingRepricer, duePending } from "./pending";
import { createMemoryReportStore } from "./store";
import { SOL, testRpc, USDC } from "./testing";
import { NOON, scenarioCoinGecko, scenarioRpc, scenarioSpec } from "./testing-job";
import { type PricingState, queuedView } from "./view";

const NOW = NOON + 60 * 60_000;
/** 30 s before now: the candle before it is closed but not final yet. */
const FILL_AT = NOW - 30_000;

async function finishedJob() {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const swaps = [
    {
      n: 1,
      at: FILL_AT,
      sell: { mint: SOL, raw: 10n ** 9n },
      buy: { mint: USDC, raw: 150n * 10n ** 6n },
    },
  ];
  const rpc = testRpc(fakeRpc(scenarioRpc(swaps)).fetch, { clock, log, timers });
  const coingecko = scenarioCoinGecko(clock);
  const store = createMemoryReportStore({ clock });
  const spec = scenarioSpec(clock.now());
  store.put({ view: queuedView(spec, clock.now()), plan: "keyless", finishedAt: null });
  const job = startJob({ rpc, coingecko, store, clock, timers, log }, spec);
  await job.done;
  const repricer = createPendingRepricer({ store, clock, log }, job);
  return { clock, coingecko, store, job, repricer, view: () => store.get(spec.reportId)?.view };
}

describe("pending rows", () => {
  it("shows a fill inside the index lag as pending, then prices it once due", async () => {
    const { clock, view, job, repricer, coingecko } = await finishedJob();
    expect(view()).toMatchObject({ state: "done" });
    expect(view()?.rows[0]?.unpricedReason).toBe("pending");
    const finalAt = job.state()?.retryAt[0] ?? 0;
    // The minute candle before the fill ended at 12:59:00; final 2 minutes later.
    expect(finalAt).toBe(Math.floor(FILL_AT / 60_000) * 60_000 + INDEX_LAG_MS);

    expect(repricer.poke()).toBeNull();
    clock.set(finalAt - 1);
    expect(repricer.poke()).toBeNull();
    const calls = coingecko.candleCalls.length;

    clock.set(finalAt);
    const flight = repricer.poke();
    expect(flight).not.toBeNull();
    // One re-price at a time.
    expect(repricer.poke()).toBe(flight);
    await flight;
    expect(coingecko.candleCalls.length).toBeGreaterThan(calls);
    const row = view()?.rows[0];
    expect(row?.unpricedReason).toBeNull();
    expect(row?.reference?.evidence.method).toBe("pair_1m");
    expect(view()).toMatchObject({ state: "done", summary: { priced: 1, unpriced: {} } });
    expect(repricer.poke()).toBeNull();
  });

  it("never re-prices a report that is not done", async () => {
    const { clock, store, job, repricer, view } = await finishedJob();
    const id = job.reportId;
    store.update(id, (r) => ({ ...r, view: { ...r.view, state: "failed" } }));
    clock.set(NOW + 10 * 60_000);
    expect(repricer.poke()).toBeNull();
    expect(view()?.rows[0]?.unpricedReason).toBe("pending");
  });
});

describe("duePending", () => {
  const state = (retryAt: UnixMs | null) =>
    ({
      priced: [
        { reference: null, unpricedReason: "pending" },
        { reference: null, unpricedReason: "no_pool" },
      ],
      retryAt: [retryAt, null],
    }) as unknown as PricingState;

  it.each([
    // [final at, last try, now, due?]
    [1_000, undefined, 999, false],
    [1_000, undefined, 1_000, true],
    [null, undefined, 0, true],
    [1_000, 5_000, 5_000 + INDEX_LAG_MS - 1, false],
    [1_000, 5_000, 5_000 + INDEX_LAG_MS, true],
  ] as const)("final %s, tried %s, now %i → %s", (finalAt, tried, now, due) => {
    const last = new Map<number, number>(tried === undefined ? [] : [[0, tried]]);
    const s = state(finalAt === null ? null : unixMs(finalAt));
    expect(duePending(s, now, last)).toEqual(due ? [0] : []);
  });
});
