import { decode } from "@upb/core/contract/codec";
import { CreateReportResponseSchema, ReportViewSchema } from "@upb/core/contract/report";
import { type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ReportView } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness } from "../../http/testing";
import { createAdmission, JOB_CONCURRENCY } from "./admission";
import { type ReportRouteApi, reportRoutes } from "./routes";
import { rowFor } from "./rows";
import { reportSummary } from "./summary";
import { SOL, USDC, WALLET } from "./testing";
import { AT, E18, pairReference, screenedSwap } from "./testing-rows";

const ID = "rpt_0123456789abcdefABCD";

function viewWithRow(): ReportView {
  const row = rowFor(
    screenedSwap(1, SOL, 10n ** 9n, USDC, 150n * 10n ** 6n),
    { reference: pairReference(SOL, USDC, 151n * E18, E18), unpricedReason: null },
    [],
  );
  const window = { from: unixMs(AT - 86_400_000), to: AT };
  return {
    reportId: ID,
    wallet: WALLET as Wallet,
    plan: "keyless",
    state: "done",
    progress: { done: 1, total: 1, estimateCalls: 4, nextPriceAt: null },
    rows: [row],
    summary: reportSummary({
      rows: [row],
      discovery: { scanned: 3, skipped: {}, swaps: [], overLimit: 0 },
      plan: "keyless",
      window,
      limits: { maxSwaps: 10, days: 2 },
    }),
    error: null,
    createdAt: AT,
  };
}

function setup(start?: ReportRouteApi["start"]) {
  const clock = fixedClock();
  const started: [Wallet, UnixMs, string | undefined][] = [];
  const api: ReportRouteApi = {
    get: (id) => (id === ID ? viewWithRow() : null),
    start:
      start ??
      (async (wallet, now, client) => {
        started.push([wallet, now, client]);
        return { reportId: ID, estimateCalls: 40 };
      }),
  };
  const app = routeHarness(reportRoutes(api), {
    clock,
    log: captureLog(),
    timers: fakeTimers(clock),
  });
  return { app, started, clock };
}

const post = (wallet: unknown) => jsonPost("/api/v1/reports", { wallet });

describe("POST /api/v1/reports", () => {
  it("starts a report and answers its id and estimate", async () => {
    const { app, started, clock } = setup();
    const response = await app.fetch(post(WALLET));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = decode(CreateReportResponseSchema, await response.text());
    expect(body).toEqual({ ok: true, value: { reportId: ID, estimate: { calls: 40 } } });
    expect(started).toEqual([[WALLET, clock.now(), "ip4:198.51.100.10"]]);
  });

  it("forwards the HTTP client identity to api.start", async () => {
    const { app, started, clock } = setup();
    const response = await app.fetch(post(WALLET), "198.51.100.88");
    expect(response.status).toBe(200);
    expect(started).toEqual([[WALLET, clock.now(), "ip4:198.51.100.88"]]);
  });

  it.each([["not an address"], [""], [42]])("refuses %j as a wallet", async (wallet) => {
    const { app, started } = setup();
    const response = await app.fetch(post(wallet));
    expect(response.status).toBe(400);
    expect(started).toHaveLength(0);
  });

  it("refuses unknown fields", async () => {
    const { app } = setup();
    const response = await app.fetch(jsonPost("/api/v1/reports", { wallet: WALLET, plan: "x" }));
    expect(await errorCode(response)).toBe("bad_request");
  });

  it("allows 3 per minute per client", async () => {
    const { app } = setup();
    for (let i = 0; i < 3; i += 1) expect((await app.fetch(post(WALLET))).status).toBe(200);
    const fourth = await app.fetch(post(WALLET));
    expect(fourth.status).toBe(429);
    expect(await errorCode(fourth)).toBe("rate_limited");
    // Another client has its own allowance.
    expect((await app.fetch(post(WALLET), "198.51.100.77")).status).toBe(200);
  });

  it("passes a job-limit refusal on with Retry-After", async () => {
    const { app } = setup(async () => {
      throw new ApiError("rate_limited", "busy", { scope: "hourly", retryAfterS: 1200 });
    });
    const response = await app.fetch(post(WALLET));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1200");
    expect(await response.json()).toMatchObject({
      error: { code: "rate_limited", detail: { scope: "hourly" } },
    });
  });

  it.each([
    ["unavailable", 503],
    ["plan_error", 503],
    ["budget_exhausted", 503],
  ] as const)("answers %s from the service as %i", async (code, status) => {
    const { app } = setup(async () => {
      throw new ApiError(code, "x");
    });
    const response = await app.fetch(post(WALLET));
    expect(response.status).toBe(status);
    expect(await errorCode(response)).toBe(code);
  });
});

describe("GET /api/v1/reports/:id", () => {
  it("answers the view through the contract schema", async () => {
    const { app } = setup();
    const response = await app.fetch(`/api/v1/reports/${ID}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    const text = await response.text();
    const decoded = decode(ReportViewSchema, text);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.value.rows[0]?.cost.marketOut).toBe(151_000_000n);
    // Amounts travel as decimal strings, never floats.
    expect(text).toContain('"marketOut":"151000000"');
  });

  it.each([["rpt_unknown_0000000000"], ["short"], ["bad*id*000000000000000"]])(
    "%s is not found",
    async (id) => {
      const { app } = setup();
      const response = await app.fetch(`/api/v1/reports/${id}`);
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("not_found");
    },
  );
});

describe("createAdmission", () => {
  it("allows one running job keyless and two on Analyst", () => {
    const admission = createAdmission(fixedClock());
    expect(JOB_CONCURRENCY).toEqual({ keyless: 1, demo: 1, analyst: 2 });
    expect(admission.admit("keyless", 1)).toMatchObject({ ok: false, scope: "concurrency" });
    expect(admission.admit("analyst", 1)).toEqual({ ok: true });
    expect(admission.admit("analyst", 2)).toMatchObject({ ok: false, scope: "concurrency" });
  });

  it("allows 10 new reports per rolling hour keyless and on Demo, none capped on Analyst", () => {
    const clock = fixedClock();
    const admission = createAdmission(clock);
    for (let i = 0; i < 10; i += 1) {
      expect(admission.admit(i % 2 === 0 ? "keyless" : "demo", 0)).toEqual({ ok: true });
      clock.advance(60_000);
    }
    expect(admission.admit("keyless", 0)).toEqual({
      ok: false,
      scope: "hourly",
      retryAfterS: 3_600 - 600,
    });
    // The oldest report leaves the hour exactly an hour after it started, not a millisecond sooner.
    clock.advance(3_600_000 - 600_000 - 1);
    expect(admission.admit("demo", 0)).toEqual({ ok: false, scope: "hourly", retryAfterS: 1 });
    clock.advance(1);
    expect(admission.admit("demo", 0)).toEqual({ ok: true });
    expect(admission.admit("demo", 0)).toMatchObject({ ok: false, scope: "hourly" });
    const analyst = createAdmission(clock);
    for (let i = 0; i < 20; i += 1) expect(analyst.admit("analyst", 0)).toEqual({ ok: true });
  });
});
