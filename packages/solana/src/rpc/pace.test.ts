import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  type AcquireOptions,
  createPacer,
  INTERACTIVE_RESERVE_SHARE,
  limitsFor,
  limitsForRps,
  type PaceLimits,
  PUBLIC_MAINNET_LIMITS,
  PUBLIC_MAINNET_ORIGIN,
  PUBLIC_RPC_LIMITS,
} from "./pace";
import { RpcError } from "./transport";

const LIMITS: PaceLimits = {
  windowMs: 10_000,
  overall: 8,
  perMethod: 3,
  backOffMs: 5_000,
  maxWaitMs: 15_000,
};

function setup(limits = LIMITS) {
  const clock = fixedClock(0);
  const timers = fakeTimers(clock);
  const pacer = createPacer({ clock, timers, limits });
  const granted: string[] = [];
  const go = (method: string, cost = 1, options?: AcquireOptions) =>
    pacer.acquire(method, cost, options).then(
      () => granted.push(`${method}@${clock.now()}`),
      (e: unknown) => granted.push(`${method}!${e instanceof RpcError ? e.kind : "other"}`),
    );
  return { clock, timers, pacer, granted, go };
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
async function settle(timers: ReturnType<typeof fakeTimers>, ms: number) {
  for (let t = 0; t < ms; t += 1_000) {
    await flush();
    timers.tick(1_000);
  }
  for (let i = 0; i < 5; i++) await flush();
}

describe("createPacer", () => {
  it("lets calls through at once while they fit", async () => {
    const { go, granted } = setup();
    await Promise.all([go("a"), go("a"), go("b", 2)]);
    expect(granted).toEqual(["a@0", "a@0", "b@0"]);
  });

  it("holds a method to its per-method limit and the URL to its overall limit", async () => {
    const { go, granted, timers } = setup();
    for (let i = 0; i < 4; i++) void go("getTransaction");
    for (let i = 0; i < 6; i++) void go("getSlot", 1);
    await settle(timers, 12_000);
    expect(granted.filter((g) => g.startsWith("getTransaction"))).toEqual([
      "getTransaction@0",
      "getTransaction@0",
      "getTransaction@0",
      "getTransaction@10000",
    ]);
    const slots = granted.filter((g) => g.startsWith("getSlot"));
    expect(slots.slice(0, 3)).toEqual(["getSlot@0", "getSlot@0", "getSlot@0"]);
    expect(slots.slice(3)).toEqual(["getSlot@10000", "getSlot@10000", "getSlot@10000"]);
  });

  it("counts every item of a batch", async () => {
    const { go, granted, timers } = setup();
    void go("getTransaction", 3);
    void go("getTransaction", 1);
    await settle(timers, 11_000);
    expect(granted).toEqual(["getTransaction@0", "getTransaction@10000"]);
  });

  it("fails a call that would wait past maxWaitMs as paced", async () => {
    const { go, granted } = setup({ ...LIMITS, maxWaitMs: 5_000 });
    await Promise.all([go("m", 3), go("m")]);
    expect(granted).toEqual(["m@0", "m!paced"]);
  });

  it("backs off 5 s after a 429 and never retries into it", async () => {
    const { go, granted, pacer, clock } = setup();
    pacer.rateLimited();
    await go("getSlot");
    clock.advance(4_999);
    await go("getSlot");
    clock.advance(1);
    await go("getSlot");
    expect(granted).toEqual(["getSlot!backing_off", "getSlot!backing_off", "getSlot@5000"]);
  });

  it("reserves 25% capacity for interactive calls when background traffic is saturated", async () => {
    expect(INTERACTIVE_RESERVE_SHARE).toBe(0.25);
    const { go, granted, timers, pacer } = setup({
      windowMs: 10_000,
      overall: 8,
      perMethod: 8,
      backOffMs: 5_000,
      maxWaitMs: 15_000,
    });
    expect(pacer.maxCost("getTransaction", "background")).toBe(6);
    expect(pacer.maxCost("sendTransaction", "interactive")).toBe(8);
    // Background fills its 75% share (6 of 8); a 7th background call must wait for the window.
    await go("getTransaction", 6, { priority: "background" });
    void go("getTransaction", 1, { priority: "background" });
    // Interactive swap calls use the reserved 25% (2 remaining slots) immediately at t=0.
    await Promise.all([
      go("simulateTransaction", 1, { priority: "interactive" }),
      go("sendTransaction", 1, { priority: "interactive" }),
    ]);
    expect(granted).toEqual(["getTransaction@0", "simulateTransaction@0", "sendTransaction@0"]);
    await settle(timers, 10_000);
    expect(granted).toEqual([
      "getTransaction@0",
      "simulateTransaction@0",
      "sendTransaction@0",
      "getTransaction@10000",
    ]);
  });

  it("keeps the 25% interactive reserve usable after clock advances with next-window background queued", async () => {
    const { go, granted, timers } = setup({
      windowMs: 10_000,
      overall: 8,
      perMethod: 8,
      backOffMs: 5_000,
      maxWaitMs: 15_000,
    });
    // At t=0, background fills its 75% cap (6) and queues 2 more for the next window (t=10_000).
    await go("getTransaction", 6, { priority: "background" });
    const queuedBg = go("getTransaction", 2, { priority: "background" });
    // Advance clock 1 ms past t=0: both t=0 (cost 6) and t=10_000 (cost 2) are within ±windowMs
    // of t=1, but no single 10 s window contains both. Both reserved interactive slots fit at t=1.
    timers.tick(1);
    await Promise.all([
      go("sendTransaction", 1, { priority: "interactive" }),
      go("simulateTransaction", 1, { priority: "interactive" }),
    ]);
    expect(granted).toEqual(["getTransaction@0", "sendTransaction@1", "simulateTransaction@1"]);
    // A 3rd interactive call at t=1 exceeds [0, 10_000) (6+1+1+1=9 > 8), so it waits until t=10_000.
    const thirdInteractive = go("sendTransaction", 1, { priority: "interactive" });
    timers.tick(9_999);
    await Promise.all([queuedBg, thirdInteractive]);
    expect(granted).toEqual([
      "getTransaction@0",
      "sendTransaction@1",
      "simulateTransaction@1",
      "getTransaction@10000",
      "sendTransaction@10000",
    ]);
  });

  it("enforces sliding-window limits across future queued grants without over-booking", async () => {
    const { go, granted, timers } = setup({
      windowMs: 10_000,
      overall: 8,
      perMethod: 8,
      backOffMs: 5_000,
      maxWaitMs: 15_000,
    });
    // Background fills current window (6 at t=0) and queues a full next window (6 at t=10_000).
    await go("getTransaction", 6, { priority: "background" });
    const queuedBg = go("getTransaction", 6, { priority: "background" });
    // At t=1, interactive takes both reserved slots (2 at t=1): [0,10_000) has 8, [1,10_001) has 8.
    timers.tick(1);
    await go("sendTransaction", 2, { priority: "interactive" });
    expect(granted).toEqual(["getTransaction@0", "sendTransaction@1"]);
    // At t=2, another interactive call (cost 1) cannot fit at t=10_000 because [1, 10_001) already
    // holds 2 (at t=1) + 6 (at t=10_000) = 8; it must wait until t=10_001 when t=1 expires.
    timers.tick(1);
    const delayed = go("sendTransaction", 1, { priority: "interactive" });
    timers.tick(9_998);
    await queuedBg;
    for (let i = 0; i < 5; i++) await flush();
    expect(granted).toEqual(["getTransaction@0", "sendTransaction@1", "getTransaction@10000"]);
    timers.tick(1);
    await delayed;
    expect(granted).toEqual([
      "getTransaction@0",
      "sendTransaction@1",
      "getTransaction@10000",
      "sendTransaction@10001",
    ]);
  });

  it("scopes 429 back-off by priority and method so background 429s do not block live swaps", async () => {
    const { go, granted, pacer, clock } = setup();
    pacer.rateLimited({ priority: "background" });
    await Promise.all([
      go("getTransaction", 1, { priority: "background" }),
      go("getSignaturesForAddress", 1, { priority: "background" }),
      go("simulateTransaction", 1, { priority: "interactive" }),
      go("sendTransaction", 1, { priority: "interactive" }),
      go("getLatestBlockhash", 1, { priority: "interactive" }),
      go("getSignatureStatuses", 1, { priority: "interactive" }),
    ]);
    expect(granted).toEqual([
      "getTransaction!backing_off",
      "getSignaturesForAddress!backing_off",
      "simulateTransaction@0",
      "sendTransaction@0",
      "getLatestBlockhash@0",
      "getSignatureStatuses@0",
    ]);
    // Method-scoped 429 blocks only that method.
    pacer.rateLimited({ method: "getTransaction", priority: "interactive" });
    granted.length = 0;
    await Promise.all([
      go("getTransaction", 1, { priority: "interactive" }),
      go("sendTransaction", 1, { priority: "interactive" }),
    ]);
    expect(granted).toEqual(["getTransaction!backing_off", "sendTransaction@0"]);
    // After backOffMs expires, background calls recover.
    clock.advance(5_000);
    granted.length = 0;
    await go("getTransaction", 1, { priority: "background" });
    expect(granted).toEqual(["getTransaction@5000"]);
  });

  it("aborts queued waits immediately, clearing timers and releasing capacity", async () => {
    const { go, granted, timers, pacer } = setup({
      ...LIMITS,
      overall: 4,
      perMethod: 2,
      spacingMs: { getTransaction: 1_300 },
    });
    // Already-aborted signal fails without consuming capacity or timers.
    const preAborted = new AbortController();
    preAborted.abort();
    await go("getSlot", 1, { signal: preAborted.signal });
    expect(granted).toEqual(["getSlot!aborted"]);
    expect(timers.pending()).toBe(0);

    // Fill getSlot (perMethod = 2), then queue a 3rd waiter and abort it mid-wait.
    granted.length = 0;
    await go("getSlot", 2);
    const midAbort = new AbortController();
    const waiter = go("getSlot", 1, { signal: midAbort.signal });
    expect(timers.pending()).toBe(1);
    midAbort.abort();
    await waiter;
    expect(granted).toEqual(["getSlot@0", "getSlot!aborted"]);
    expect(timers.pending()).toBe(0);

    // Aborting a spaced getTransaction waiter releases its scheduled slot for the next caller.
    granted.length = 0;
    await go("getTransaction");
    const txAbort = new AbortController();
    const cancelled = pacer.acquire("getTransaction", 1, { signal: txAbort.signal });
    txAbort.abort();
    await expect(cancelled).rejects.toMatchObject({ kind: "aborted" });
    expect(timers.pending()).toBe(0);
    const next = go("getTransaction");
    for (let t = 0; t < 1_300; t += 100) {
      await flush();
      timers.tick(100);
    }
    await next;
    expect(granted).toEqual(["getTransaction@0", "getTransaction@1300"]);
  });

  it("holds a named method to its own, tighter limit", async () => {
    const { go, granted, timers, pacer } = setup({ ...LIMITS, methods: { getTransaction: 2 } });
    expect(pacer.maxCost("getTransaction")).toBe(2);
    expect(pacer.maxCost("getSlot")).toBe(3);
    for (let i = 0; i < 3; i++) void go("getTransaction");
    await settle(timers, 11_000);
    expect(granted).toEqual(["getTransaction@0", "getTransaction@0", "getTransaction@10000"]);
    await expect(pacer.acquire("getTransaction", 3)).rejects.toThrow(RangeError);
  });

  it("sends a spaced method one item at a time, that far apart", async () => {
    const { go, granted, timers, pacer } = setup({
      ...LIMITS,
      spacingMs: { getTransaction: 1_300 },
    });
    expect(pacer.maxCost("getTransaction")).toBe(1);
    for (let i = 0; i < 3; i++) void go("getTransaction");
    for (let t = 0; t < 4_000; t += 100) {
      await flush();
      timers.tick(100);
    }
    await flush();
    expect(granted).toEqual(["getTransaction@0", "getTransaction@1300", "getTransaction@2600"]);
  });

  it("spaces getTransaction only on the public mainnet endpoint and derives paid RPS tiers", () => {
    expect(limitsFor(PUBLIC_MAINNET_ORIGIN)).toBe(PUBLIC_MAINNET_LIMITS);
    expect(limitsFor("https://rpc.example.com")).toBe(PUBLIC_RPC_LIMITS);
    expect(limitsFor("https://rpc.example.com", null)).toBe(PUBLIC_RPC_LIMITS);
    expect(limitsFor("https://mainnet.helius-rpc.com", 50)).toEqual({
      windowMs: 10_000,
      overall: 500,
      perMethod: 250,
      backOffMs: 5_000,
      maxWaitMs: 15_000,
    });
    expect(limitsForRps(1)).toEqual({
      windowMs: 10_000,
      overall: 10,
      perMethod: 5,
      backOffMs: 5_000,
      maxWaitMs: 15_000,
    });
    expect(() => limitsForRps(0)).toThrow(RangeError);
    expect(() => limitsForRps(-5)).toThrow(RangeError);
    expect(() => limitsForRps(2.5)).toThrow(RangeError);
    const pacer = createPacer({
      clock: fixedClock(0),
      timers: fakeTimers(),
      limits: PUBLIC_MAINNET_LIMITS,
    });
    expect(pacer.maxCost("getTransaction")).toBe(1);
    expect(pacer.maxCost("getSignaturesForAddress")).toBe(30);
  });

  it("refuses a cost the window can never hold", async () => {
    const { pacer } = setup();
    await expect(pacer.acquire("m", 4)).rejects.toThrow(RangeError);
  });
});
