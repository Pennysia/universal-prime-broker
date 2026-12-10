import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  createPacer,
  limitsFor,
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
  const go = (method: string, cost = 1) =>
    pacer.acquire(method, cost).then(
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

  it("spaces getTransaction only on the public mainnet endpoint", () => {
    expect(limitsFor(PUBLIC_MAINNET_ORIGIN)).toBe(PUBLIC_MAINNET_LIMITS);
    expect(limitsFor("https://rpc.example.com")).toBe(PUBLIC_RPC_LIMITS);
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
