import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { type Admission, createGlobalLimiter, withAdmission } from "./global-limit";

function hold(onOverrun: () => void = () => undefined) {
  const timers = fakeTimers(fixedClock(0));
  return { timers, options: { timers, maxOverrunMs: 30_000, onOverrun } };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function admitted(admission: Admission): { release(): void } {
  if (!admission.ok) throw new Error(`refused: ${admission.reason}`);
  return admission;
}

describe("concurrency", () => {
  it("with concurrency 1, rejects the second until the first releases", () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const first = admitted(limiter.admit("POST /r", { concurrency: 1 }));
    expect(limiter.admit("POST /r", { concurrency: 1 })).toEqual({
      ok: false,
      reason: "concurrency",
      retryAfterS: 1,
    });
    first.release();
    first.release(); // idempotent: never frees a slot it does not hold
    expect(limiter.inUse("POST /r")).toBe(0);
    expect(limiter.admit("POST /r", { concurrency: 1 }).ok).toBe(true);
  });

  it("releases the slot when the work throws", async () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const slot = admitted(limiter.admit("r", { concurrency: 1 }));
    await expect(
      withAdmission(
        slot,
        async () => {
          throw new Error("boom");
        },
        hold().options,
      ),
    ).rejects.toThrow("boom");
    expect(limiter.inUse("r")).toBe(0);
  });

  it("holds the slot until held work settles, even after the answer", async () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const slot = admitted(limiter.admit("r", { concurrency: 1 }));
    let finish: () => void = () => undefined;
    const work = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const deadline = new AbortController();
    const answer = withAdmission(
      slot,
      (keep) =>
        Promise.race([
          keep(work),
          new Promise<never>((_resolve, reject) => {
            deadline.signal.addEventListener("abort", () => reject(new Error("deadline")));
          }),
        ]),
      hold().options,
    );
    deadline.abort();
    await expect(answer).rejects.toThrow("deadline");
    expect(limiter.inUse("r")).toBe(1);
    expect(limiter.admit("r", { concurrency: 1 }).ok).toBe(false);
    finish();
    await settle();
    expect(limiter.inUse("r")).toBe(0);
  });

  it("frees the slot when held work fails, and at once when it settled first", async () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const { timers, options } = hold();
    const first = admitted(limiter.admit("r", { concurrency: 1 }));
    await expect(
      withAdmission(first, (keep) => keep(Promise.reject(new Error("boom"))), options),
    ).rejects.toThrow("boom");
    expect(limiter.inUse("r")).toBe(0);
    const second = admitted(limiter.admit("r", { concurrency: 1 }));
    expect(await withAdmission(second, (keep) => keep(Promise.resolve(7)), options)).toBe(7);
    expect(limiter.inUse("r")).toBe(0);
    expect(timers.pending()).toBe(0);
  });

  it("frees a slot whose work never settles at the backstop, and reports it", async () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const overruns: string[] = [];
    const { timers, options } = hold(() => overruns.push("overrun"));
    const slot = admitted(limiter.admit("r", { concurrency: 1 }));
    const answer = withAdmission(
      slot,
      async (keep) => {
        void keep(new Promise<never>(() => undefined));
        throw new Error("deadline");
      },
      options,
    );
    await expect(answer).rejects.toThrow("deadline");
    timers.tick(29_999);
    expect(limiter.inUse("r")).toBe(1);
    timers.tick(1);
    expect(limiter.inUse("r")).toBe(0);
    expect(overruns).toEqual(["overrun"]);
  });

  it("keeps routes apart", () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    admitted(limiter.admit("a", { concurrency: 1 }));
    expect(limiter.admit("b", { concurrency: 1 }).ok).toBe(true);
  });
});

describe("rates", () => {
  it("allows perMinute per minute across every client", () => {
    const clock = fixedClock(0);
    const limiter = createGlobalLimiter({ clock });
    const limit = { perMinute: 2 };
    expect(limiter.admit("r", limit).ok).toBe(true);
    expect(limiter.admit("r", limit).ok).toBe(true);
    expect(limiter.admit("r", limit)).toEqual({ ok: false, reason: "minute", retryAfterS: 30 });
    clock.advance(30_000);
    expect(limiter.admit("r", limit).ok).toBe(true);
  });

  it("allows perHour per hour (10 per hour → one every 6 min)", () => {
    const clock = fixedClock(0);
    const limiter = createGlobalLimiter({ clock });
    const limit = { perHour: 10, perMinute: 100 };
    for (let i = 0; i < 10; i++) expect(limiter.admit("r", limit).ok).toBe(true);
    expect(limiter.admit("r", limit)).toEqual({ ok: false, reason: "hour", retryAfterS: 360 });
    clock.advance(359_999);
    expect(limiter.admit("r", limit).ok).toBe(false);
    clock.advance(1);
    expect(limiter.admit("r", limit).ok).toBe(true);
  });

  it("takes no token when another limit refuses", () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const busy = { perMinute: 5, perHour: 1 };
    expect(limiter.admit("s", busy).ok).toBe(true);
    expect(limiter.admit("s", busy).ok).toBe(false); // the hour refuses...
    // ...so the minute window still holds 4, not 3.
    const minuteOnly = { perMinute: 5 };
    for (let i = 0; i < 4; i++) expect(limiter.admit("s", minuteOnly).ok).toBe(true);
    expect(limiter.admit("s", minuteOnly).ok).toBe(false);
  });

  it("refuses nonsense limits", () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    expect(() => limiter.admit("r", { concurrency: 0 })).toThrow(RangeError);
    expect(() => limiter.admit("r", { perHour: 1.5 })).toThrow(RangeError);
  });

  it("admits anything with no limits declared", () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    for (let i = 0; i < 100; i++) expect(limiter.admit("r", {}).ok).toBe(true);
  });
});
