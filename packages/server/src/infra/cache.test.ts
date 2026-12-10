import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory, HARD_MAX_AGE_MS, SWEEP_EVERY_MS } from "./cache";

/** A load the test settles by hand, recording the signal it was given. */
function deferred<V>() {
  let resolve: (value: V) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<V>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  let signal: AbortSignal | undefined;
  let calls = 0;
  const load = (s: AbortSignal) => {
    calls++;
    signal = s;
    return promise;
  };
  return { load, resolve, reject, signal: () => signal, calls: () => calls };
}

const OPTIONS = { freshMs: 1000, staleMs: 4000, maxEntries: 3 };

function setup() {
  const clock = fixedClock(0);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const factory = createCacheFactory({ clock, log, timers });
  const cache = factory.create<string>("test", OPTIONS);
  return { clock, timers, log, factory, cache };
}

const value = (v: string) => async () => v;
const failing = async (): Promise<string> => {
  throw new Error("upstream down");
};

describe("SWR cache", () => {
  it("serves fresh, then stale while one background refresh runs", async () => {
    const { clock, cache } = setup();
    expect(await cache.get("k", value("v1"))).toBe("v1");
    clock.advance(999);
    expect(await cache.get("k", value("unused"))).toBe("v1");
    clock.advance(1);
    const refresh = deferred<string>();
    expect(await cache.get("k", refresh.load)).toBe("v1");
    expect(await cache.get("k", refresh.load)).toBe("v1");
    expect(refresh.calls()).toBe(1);
    refresh.resolve("v2");
    await refresh.load(new AbortController().signal);
    expect(cache.peek("k")).toBe("v2");
  });

  it("shares one load between concurrent callers (single flight)", async () => {
    const { cache } = setup();
    const load = deferred<string>();
    const a = cache.get("k", load.load);
    const b = cache.get("k", load.load);
    load.resolve("v");
    expect(await Promise.all([a, b])).toEqual(["v", "v"]);
    expect(load.calls()).toBe(1);
  });

  it("never caches a failure", async () => {
    const { cache, factory } = setup();
    await expect(cache.get("k", failing)).rejects.toThrow("upstream down");
    expect(cache.peek("k")).toBeUndefined();
    expect(await cache.get("k", value("ok"))).toBe("ok");
    expect(factory.stats()[0]).toMatchObject({ failures: 1, loads: 2, entries: 1 });
  });

  it("keeps serving the stale value when a background refresh fails, and logs only the class", async () => {
    const { clock, cache, log } = setup();
    await cache.get("k", value("v1"));
    clock.advance(1500);
    expect(await cache.get("k", failing)).toBe("v1");
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.peek("k")).toBe("v1");
    expect(log.entries.at(-1)?.fields).toEqual({
      cache: "test",
      errorClass: "Error",
      errorCode: null,
    });
  });

  // The race: a cache that stores promises and deletes by key on failure lets a slow failing
  // load remove the newer entry that replaced it. Here a flight writes and cleans up only its own.
  it("a slow load that fails after a delete does not remove the newer entry", async () => {
    const { cache } = setup();
    const slow = deferred<string>();
    const first = cache.get("k", slow.load);
    cache.delete("k");
    expect(await cache.get("k", value("fresh"))).toBe("fresh");
    slow.reject(new Error("late failure"));
    await expect(first).rejects.toThrow("late failure");
    expect(cache.peek("k")).toBe("fresh");
  });

  it("a slow load that succeeds after a delete does not overwrite the newer entry", async () => {
    const { cache } = setup();
    const slow = deferred<string>();
    const first = cache.get("k", slow.load);
    cache.delete("k");
    expect(await cache.get("k", value("fresh"))).toBe("fresh");
    slow.resolve("old");
    expect(await first).toBe("old");
    expect(cache.peek("k")).toBe("fresh");
  });

  it("an old flight that settles first does not drop the newer flight", async () => {
    const { cache, factory } = setup();
    const a = deferred<string>();
    const b = deferred<string>();
    const first = cache.get("k", a.load);
    cache.delete("k");
    const second = cache.get("k", b.load);
    a.resolve("old");
    expect(await first).toBe("old");
    // B is still the key's flight: a third caller shares it, no third load starts.
    const third = cache.get("k", value("unused"));
    b.resolve("new");
    expect(await second).toBe("new");
    expect(await third).toBe("new");
    expect(cache.peek("k")).toBe("new");
    expect(factory.stats()[0]).toMatchObject({ loads: 2 });
  });

  it("evicts at the hard max age, on read and by the sweep", async () => {
    const { clock, timers, factory, cache } = setup();
    factory.start();
    await cache.get("a", value("A"));
    clock.advance(4999);
    expect(cache.peek("a")).toBe("A");
    clock.advance(1);
    expect(cache.peek("a")).toBeUndefined();
    await cache.get("b", value("B"));
    expect(factory.stats()[0]?.entries).toBe(1);
    timers.tick(SWEEP_EVERY_MS);
    expect(factory.stats()[0]?.entries).toBe(0);
  });

  it("is bounded, dropping the oldest entry", async () => {
    const { cache } = setup();
    for (const key of ["a", "b", "c", "d"]) await cache.get(key, value(key));
    expect(cache.peek("a")).toBeUndefined();
    expect(cache.peek("d")).toBe("d");
  });

  it("aborts loads in flight and empties on stop", async () => {
    const { factory, cache, timers } = setup();
    factory.start();
    await cache.get("a", value("A"));
    const slow = deferred<string>();
    void cache.get("b", slow.load).catch(() => undefined);
    factory.stop();
    expect(slow.signal()?.aborted).toBe(true);
    expect(cache.peek("a")).toBeUndefined();
    expect(timers.pending()).toBe(0);
  });

  it("refuses options past 24 h and duplicate names", () => {
    const { factory } = setup();
    expect(() =>
      factory.create("long", { freshMs: HARD_MAX_AGE_MS, staleMs: 1, maxEntries: 1 }),
    ).toThrow(RangeError);
    expect(() => factory.create("zero", { freshMs: 0, staleMs: 0, maxEntries: 1 })).toThrow(
      RangeError,
    );
    expect(() => factory.create("test", OPTIONS)).toThrow(/already/);
  });
});
