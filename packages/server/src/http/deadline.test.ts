import { secret } from "@upb/config/secret";
import { ApiError } from "@upb/core/model/errors";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { runWithDeadline } from "./deadline";
import { createRouter } from "./router";
import type { AnyRoute } from "./types";

/** Resolves when the signal aborts, with the reason it saw. */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** Lets promise callbacks run until the route has armed its deadline (no real time passes). */
async function untilArmed(timers: { pending(): number }): Promise<void> {
  for (let i = 0; i < 100 && timers.pending() === 0; i++) {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  }
  expect(timers.pending()).toBeGreaterThan(0);
}

describe("runWithDeadline", () => {
  it("returns the work's value and clears its timer", async () => {
    const timers = fakeTimers();
    const value = await runWithDeadline(new AbortController().signal, 1000, timers, async () => 7);
    expect(value).toBe(7);
    expect(timers.pending()).toBe(0);
  });

  it("aborts the work's signal at the deadline and rejects with deadline_exceeded", async () => {
    const timers = fakeTimers();
    let seen: AbortSignal | undefined;
    const run = runWithDeadline(new AbortController().signal, 3000, timers, (signal) => {
      seen = signal;
      return untilAborted(signal);
    });
    timers.tick(2999);
    expect(seen?.aborted).toBe(false);
    timers.tick(1);
    await expect(run).rejects.toMatchObject({ code: "deadline_exceeded" });
    expect(seen?.aborted).toBe(true);
    expect((seen?.reason as DOMException | undefined)?.name).toBe("TimeoutError");
  });

  it("does not wait for work that ignores its signal", async () => {
    const timers = fakeTimers();
    const run = runWithDeadline(
      new AbortController().signal,
      100,
      timers,
      () => new Promise(() => {}),
    );
    timers.tick(100);
    await expect(run).rejects.toBeInstanceOf(ApiError);
  });

  it("aborts when the client goes away", async () => {
    const timers = fakeTimers();
    const client = new AbortController();
    let seen: AbortSignal | undefined;
    const run = runWithDeadline(client.signal, 3000, timers, (signal) => {
      seen = signal;
      return untilAborted(signal);
    });
    client.abort();
    await expect(run).rejects.toMatchObject({ code: "deadline_exceeded" });
    expect(seen?.aborted).toBe(true);
    expect(timers.pending()).toBe(0);
  });

  it("passes the work's own errors through", async () => {
    const timers = fakeTimers();
    const run = runWithDeadline(new AbortController().signal, 100, timers, async () => {
      throw new ApiError("no_offers", "none");
    });
    await expect(run).rejects.toMatchObject({ code: "no_offers" });
  });

  it("refuses a non-positive deadline", async () => {
    await expect(
      runWithDeadline(new AbortController().signal, 0, fakeTimers(), async () => 1),
    ).rejects.toThrow(RangeError);
  });
});

describe("router deadline", () => {
  it("answers 504 deadline_exceeded, and the upstream fetch sees the abort", async () => {
    const clock = fixedClock(0);
    const timers = fakeTimers(clock);
    let upstreamSignal: AbortSignal | undefined;
    const upstream = fixtureFetch({
      "GET https://upstream.test/slow": (request) => {
        upstreamSignal = request.signal;
        return untilAborted(request.signal);
      },
    });
    const route: AnyRoute = {
      method: "GET",
      path: "/api/v1/slow",
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 5 }, global: { concurrency: 1 } },
      cache: "no-store",
      deadlineMs: 3000,
      handler: async (ctx) => upstream.fetch("https://upstream.test/slow", { signal: ctx.signal }),
    };
    const router = createRouter({
      routes: [route],
      clock,
      log: captureLog(),
      timers,
      random: (n) => new Uint8Array(n),
      internalToken: secret("x".repeat(40)),
      trustedProxyHops: 0,
    });
    const pending = router.fetch(new Request("http://api.test/api/v1/slow"), { peer: "10.0.0.1" });
    await untilArmed(timers);
    timers.tick(3000);
    const response = await pending;
    expect(response.status).toBe(504);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "deadline_exceeded",
    );
    expect(upstreamSignal?.aborted).toBe(true);
    // The concurrency slot came back with the 504.
    const again = router.fetch(new Request("http://api.test/api/v1/slow"), { peer: "10.0.0.1" });
    await untilArmed(timers);
    timers.tick(3000);
    expect((await again).status).toBe(504);
  });
});
