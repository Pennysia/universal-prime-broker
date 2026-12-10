import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { CreateReportResponseSchema, ReportViewSchema } from "@upb/core/contract/report";
import { unixMs } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { errorCode, jsonPost, TEST_ORIGIN } from "../../http/testing";
import { reportModule } from "./module";
import { createMemoryReportStore } from "./store";
import { testRpc, USDC, WALLET } from "./testing";
import { type CandleFailure, NOON, scenarioCoinGecko, scenarioRpc } from "./testing-job";

const PEER = { peer: "198.51.100.30" };

async function setup(options: { fail?: CandleFailure; unresolved?: boolean } = {}) {
  const clock = fixedClock(NOON + 60 * 60_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const coingecko = scenarioCoinGecko(clock, options.fail);
  if (options.unresolved === true) {
    coingecko.plan = () => ({ state: "unresolved", since: clock.now() });
  }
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
      rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
      coingecko,
      reportStore: createMemoryReportStore({ clock }),
      modules: [reportModule],
    },
  );
  await app.start();
  const create = async () => app.fetch(jsonPost("/api/v1/reports", { wallet: WALLET }), PEER);
  const view = async (id: string): Promise<ReportView> => {
    const response = await app.fetch(new Request(`${TEST_ORIGIN}/api/v1/reports/${id}`), PEER);
    const decoded = decode(ReportViewSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    return decoded.value;
  };
  /** Lets the background job run its next steps (fake RPC and CoinGecko answer at once). */
  const settle = async (until: () => Promise<boolean>) => {
    for (let i = 0; i < 200 && !(await until()); i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { app, clock, timers, coingecko, create, view, settle };
}

describe("reportModule", () => {
  it("serves POST and GET: a real job runs to a priced report", async () => {
    const { create, view, settle, app } = await setup();
    const response = await create();
    expect(response.status).toBe(200);
    const created = decode(CreateReportResponseSchema, await response.text());
    if (!created.ok) throw new Error("bad create response");
    const id = created.value.reportId;
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(created.value.estimate.calls).toBe(40);
    await settle(async () => (await view(id)).state === "done");
    const done = await view(id);
    expect(done).toMatchObject({ state: "done", plan: "keyless", progress: { done: 3, total: 3 } });
    expect(done.rows.map((r) => r.unpricedReason)).toEqual([null, null, "unsupported_token"]);
    expect(done.summary?.priced).toBe(2);
    await app.stop();
  });

  it("serves a wallet's running report, then reuses the finished one", async () => {
    const { create, view, settle, app } = await setup();
    const first = (await (await create()).json()) as { reportId: string };
    const again = (await (await create()).json()) as { reportId: string };
    expect(again.reportId).toBe(first.reportId);
    await settle(async () => (await view(first.reportId)).state === "done");
    const reused = (await (await create()).json()) as { reportId: string };
    expect(reused.reportId).toBe(first.reportId);
    await app.stop();
  });

  it("answers 503 unavailable while the plan is unresolved", async () => {
    const { create, app } = await setup({ unresolved: true });
    const response = await create();
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe("unavailable");
    await app.stop();
  });

  it("stop() cancels a running job and waits for it", async () => {
    const fail: CandleFailure = (q) =>
      q.currency === "token" && q.token === USDC
        ? { reason: "budget", retryAt: unixMs(NOON + 61 * 60_000) }
        : null;
    const { create, view, settle, app, coingecko } = await setup({ fail });
    const { reportId } = (await (await create()).json()) as { reportId: string };
    await settle(async () => (await view(reportId)).progress.nextPriceAt !== null);
    const calls = coingecko.candleCalls.length;
    await app.stop();
    expect(coingecko.candleCalls).toHaveLength(calls);
    const stopped = await view(reportId);
    expect(stopped).toMatchObject({ state: "failed", error: "unavailable" });
  });

  it("404s an unknown report", async () => {
    const { app } = await setup();
    const response = await app.fetch(
      new Request(`${TEST_ORIGIN}/api/v1/reports/AAAAAAAAAAAAAAAAAAAAAA`),
      PEER,
    );
    expect(response.status).toBe(404);
    await app.stop();
  });
});
