import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createPacer, type PaceLimits } from "./pace";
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
    expect(granted).toEqual(["getSlot!rate_limited", "getSlot!rate_limited", "getSlot@5000"]);
  });

  it("refuses a cost the window can never hold", async () => {
    const { pacer } = setup();
    await expect(pacer.acquire("m", 4)).rejects.toThrow(RangeError);
  });
});
