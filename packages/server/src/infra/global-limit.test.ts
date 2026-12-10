import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { type Admission, createGlobalLimiter, withAdmission } from "./global-limit";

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
      withAdmission(slot, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(limiter.inUse("r")).toBe(0);
  });

  it("releases the slot when the work is aborted", async () => {
    const limiter = createGlobalLimiter({ clock: fixedClock(0) });
    const slot = admitted(limiter.admit("r", { concurrency: 1 }));
    const controller = new AbortController();
    const work = withAdmission(
      slot,
      () =>
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener("abort", () => reject(controller.signal.reason));
        }),
    );
    expect(limiter.inUse("r")).toBe(1);
    controller.abort(new DOMException("deadline", "TimeoutError"));
    await expect(work).rejects.toThrow("deadline");
    expect(limiter.inUse("r")).toBe(0);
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
