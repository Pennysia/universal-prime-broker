/**
 * The anomalous flag: a row is flagged when the Analyst wallet-trade listing marks its
 * transaction anomalous, and the flag survives the wire schema the web renders from.
 */
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { decode, encode } from "@upb/core/contract/codec";
import { ReportViewSchema } from "@upb/core/contract/report";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { startJob } from "./job";
import { createMemoryReportStore } from "./store";
import { POOL, signatureOf, testRpc } from "./testing";
import { NOON, SWAPS, scenarioCoinGecko, scenarioRpc, scenarioSpec } from "./testing-job";
import { queuedView } from "./view";

async function run(plan: "keyless" | "analyst") {
  const clock = fixedClock(NOON + 60 * 60_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const store = createMemoryReportStore({ clock });
  const spec = { ...scenarioSpec(clock.now()), profile: PLAN_PROFILES[plan] };
  store.put({ view: queuedView(spec, clock.now()), plan, finishedAt: null });
  const asked: unknown[] = [];
  const coingecko = {
    ...scenarioCoinGecko(clock),
    walletTrades: async (query: unknown) => {
      asked.push(query);
      const hints = SWAPS.map((s) => ({
        txHash: signatureOf(s.n),
        pools: [POOL],
        blockTime: unixMs(s.at),
        anomalous: s.n === 1,
      }));
      return { ok: true as const, value: { hints, complete: true } };
    },
  };
  const rpc = testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers });
  const job = startJob({ rpc, coingecko, store, clock, timers, log }, spec);
  await job.done;
  const view = store.get(spec.reportId)?.view;
  if (view === undefined) throw new Error("no view");
  return { view, asked, spec };
}

describe("the anomalous flag", () => {
  it("flags the rows the Analyst listing marks anomalous, through the wire schema", async () => {
    const { view, asked, spec } = await run("analyst");
    expect(asked).toEqual([{ wallet: spec.wallet, from: spec.window.from, to: spec.window.to }]);
    expect(view.rows.map((r) => r.flags)).toEqual([["anomalous"], [], []]);
    const wire = decode(ReportViewSchema, encode(ReportViewSchema, view));
    expect(wire.ok && wire.value.rows.map((r) => r.flags)).toEqual([["anomalous"], [], []]);
  });

  it("other plans never ask for the listing and flag nothing", async () => {
    const { view, asked } = await run("keyless");
    expect(asked).toEqual([]);
    expect(view.rows.every((r) => r.flags.length === 0)).toBe(true);
  });
});
