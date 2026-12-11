import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { CreateReportResponseSchema, ReportViewSchema } from "@upb/core/contract/report";
import { wallet as asWallet, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { ReportView } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { errorCode, jsonPost, TEST_ORIGIN } from "../../http/testing";
import { CLIENT_REPORTS_PER_HOUR } from "./admission";
import { createReportService, reportModule } from "./module";
import { createMemoryReportStore, SWEEP_EVERY_MS } from "./store";
import { addressOf, SOL, testRpc, USDC, WALLET } from "./testing";
import { type CandleFailure, NOON, scenarioCoinGecko, scenarioRpc } from "./testing-job";

const PEER = { peer: "198.51.100.30" };

async function setup(
  options: {
    fail?: CandleFailure;
    unresolved?: boolean;
    plan?: "keyless" | "demo";
    dayRemaining?: number;
    ttlMs?: number;
    swaps?: Parameters<typeof scenarioRpc>[0];
  } = {},
) {
  const clock = fixedClock(NOON + 60 * 60_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const coingecko = scenarioCoinGecko(clock, options.fail, options.plan);
  if (options.unresolved === true) {
    coingecko.plan = () => ({ state: "unresolved", since: clock.now() });
  }
  const { dayRemaining } = options;
  if (dayRemaining !== undefined) {
    const counters = coingecko.counters;
    coingecko.counters = () => counters().map((c) => ({ ...c, dayRemaining }));
  }
  const chain = fakeRpc(scenarioRpc(options.swaps));
  let nextId = 7;
  const app = await createApp(
    parseConfig({ NODE_ENV: "test" }),
    {
      clock,
      fetch: fixtureFetch({}).fetch,
      log,
      random: (n) => new Uint8Array(n).fill(nextId++),
      timers,
    },
    {
      rpc: testRpc(chain.fetch, { clock, log, timers }),
      coingecko,
      reportStore: createMemoryReportStore({
        clock,
        ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
      }),
      modules: [reportModule],
    },
  );
  await app.start();
  const create = async (wallet: string = WALLET, peer: string = PEER.peer) =>
    app.fetch(jsonPost("/api/v1/reports", { wallet }), { peer });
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
  return { app, clock, timers, log, coingecko, chain, create, view, settle };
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

  it("refuses a report the day budget cannot pay one swap for, before any chain read", async () => {
    // Demo reserves 75/300 daily calls for Shop; 78 left leaves only 3 report calls (< 4).
    const { create, app, chain } = await setup({ plan: "demo", dayRemaining: 78 });
    const response = await create();
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe("budget_exhausted");
    expect(chain.calls).toEqual([]);
    await app.stop();
  });

  it("shrinks the swap limit to what the report share of the day budget pays for", async () => {
    // 83 left on Demo = 75 reserved for Shop + 8 for reports (= 2 swaps).
    const { create, view, settle, app } = await setup({ plan: "demo", dayRemaining: 83 });
    const { reportId } = (await (await create()).json()) as { reportId: string };
    await settle(async () => (await view(reportId)).state === "done");
    expect((await view(reportId)).rows).toHaveLength(2);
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

  it("enforces per-client hourly admission over HTTP without blocking other clients", async () => {
    const { create, view, settle, clock, app } = await setup();
    const clientA = "198.51.100.31";
    const clientB = "198.51.100.32";
    for (let i = 0; i < CLIENT_REPORTS_PER_HOUR.keyless; i += 1) {
      const response = await create(addressOf(10 + i), clientA);
      expect(response.status).toBe(200);
      const { reportId } = (await response.json()) as { reportId: string };
      await settle(async () => (await view(reportId)).state === "done");
      // Space requests across minutes so the 3/min router limit does not fire first.
      clock.advance(60_000);
    }
    const refused = await create(addressOf(50), clientA);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.json()).toMatchObject({
      error: { code: "rate_limited", detail: { scope: "client_hourly" } },
    });
    // Another client still has its own hourly allowance.
    const other = await create(addressOf(51), clientB);
    expect(other.status).toBe(200);
    const { reportId } = (await other.json()) as { reportId: string };
    await settle(async () => (await view(reportId)).state === "done");
    await app.stop();
  });

  it("stops an evicted running job and keeps its concurrency slot until it settles", async () => {
    const clock = fixedClock(NOON + 60 * 60_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const fail: CandleFailure = (q) =>
      q.currency === "token" && q.token === USDC
        ? { reason: "budget", retryAt: unixMs(clock.now() + 60_000) }
        : null;
    const coingecko = scenarioCoinGecko(clock, fail);
    const store = createMemoryReportStore({ clock, ttlMs: 30_000 });
    let nextId = 20;
    const service = createReportService({
      config: parseConfig({ NODE_ENV: "test" }),
      clock,
      timers,
      log,
      random: (n) => new Uint8Array(n).fill(nextId++),
      rpc: testRpc(fakeRpc(scenarioRpc()).fetch, { clock, log, timers }),
      coingecko,
      providers: undefined as never,
      cache: undefined as never,
      stores: { orders: undefined as never, reports: store },
      services: {
        get() {
          throw new Error("unused");
        },
      },
    });
    service.start();
    const { reportId } = await service.api.start(asWallet(WALLET), unixMs(clock.now()), "client-a");
    for (let i = 0; i < 100 && service.api.get(reportId)?.progress.nextPriceAt === null; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(service.api.get(reportId)?.progress.nextPriceAt).not.toBeNull();

    // Expire the report from the store while the job is paused; polling must not drop
    // concurrency before the aborted job settles, and stop() must clear all job timers.
    clock.advance(30_000);
    expect(service.api.get(reportId)).toBeNull();
    await expect(
      service.api.start(asWallet(addressOf(60)), unixMs(clock.now()), "client-b"),
    ).rejects.toMatchObject({ code: "rate_limited", detail: { scope: "concurrency" } });

    await service.stop();
    expect(timers.pending()).toBe(0);
  });

  it("aborts an in-flight PendingRepricer when its finished report is evicted", async () => {
    const now = NOON + 60 * 60_000;
    const recentSwap = {
      n: 1,
      at: now - 30_000,
      sell: { mint: SOL, raw: 10n ** 9n },
      buy: { mint: USDC, raw: 150n * 10n ** 6n },
    };
    const ttlMs = INDEX_LAG_MS + 120_000;
    const { create, view, settle, clock, timers, log, coingecko, app } = await setup({
      swaps: [recentSwap],
      ttlMs,
    });
    const origCandles = coingecko.candles;
    let blockReprice = false;
    let repriceStarted = false;
    let releaseReprice: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseReprice = resolve;
    });
    coingecko.candles = async (q, p) => {
      if (blockReprice) {
        repriceStarted = true;
        await gate;
      }
      return origCandles(q, p);
    };
    const { reportId } = (await (await create()).json()) as { reportId: string };
    await settle(async () => (await view(reportId)).state === "done");

    blockReprice = true;
    clock.advance(INDEX_LAG_MS + 60_000);
    await view(reportId);
    await settle(async () => repriceStarted);
    expect(repriceStarted).toBe(true);

    // Expire the report mid-reprice and trigger sweep/prune before the candle call settles.
    clock.advance(60_000);
    timers.tick(SWEEP_EVERY_MS);
    const gone = await app.fetch(new Request(`${TEST_ORIGIN}/api/v1/reports/${reportId}`), PEER);
    expect(gone.status).toBe(404);
    await app.stop();
    releaseReprice();
    await new Promise((resolve) => setImmediate(resolve));
    expect(log.entries.some((e) => e.event === "report.repriced")).toBe(false);
    expect(timers.pending()).toBe(0);
  });
});
