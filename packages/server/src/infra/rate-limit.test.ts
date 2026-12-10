import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createRateLimiter, rateLimitHeaders } from "./rate-limit";

const LIMIT = { perMinute: 60, burst: 3 };

describe("createRateLimiter", () => {
  it("allows a burst, then refuses with Retry-After", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0) });
    const results = [1, 2, 3, 4].map(() => limiter.take("a", LIMIT));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    const refused = results[3];
    expect(refused?.retryAfterS).toBe(1);
    expect(refused?.resetS).toBe(3);
  });

  it("refills at perMinute on the injected clock", () => {
    const clock = fixedClock(0);
    const limiter = createRateLimiter({ clock });
    for (let i = 0; i < 3; i++) limiter.take("a", LIMIT);
    expect(limiter.take("a", LIMIT).ok).toBe(false);
    clock.advance(999);
    expect(limiter.take("a", LIMIT).ok).toBe(false);
    clock.advance(1);
    expect(limiter.take("a", LIMIT).ok).toBe(true);
    expect(limiter.take("a", LIMIT).ok).toBe(false);
    clock.advance(60_000);
    expect(limiter.take("a", LIMIT).remaining).toBe(2);
  });

  it("counts a slow limit exactly (3 per minute → one every 20 s)", () => {
    const clock = fixedClock(0);
    const limiter = createRateLimiter({ clock });
    const slow = { perMinute: 3, burst: 1 };
    expect(limiter.take("r", slow).ok).toBe(true);
    const refused = limiter.take("r", slow);
    expect(refused.ok).toBe(false);
    expect(refused.retryAfterS).toBe(20);
    clock.advance(19_999);
    expect(limiter.take("r", slow).ok).toBe(false);
    clock.advance(1);
    expect(limiter.take("r", slow).ok).toBe(true);
  });

  it("keeps clients apart", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0) });
    const one = { perMinute: 1, burst: 1 };
    expect(limiter.take("a", one).ok).toBe(true);
    expect(limiter.take("a", one).ok).toBe(false);
    expect(limiter.take("b", one).ok).toBe(true);
  });

  it("bounds its memory, dropping the least recently used bucket", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0), maxKeys: 2 });
    const one = { perMinute: 1, burst: 1 };
    limiter.take("a", one);
    limiter.take("b", one);
    limiter.take("a", one); // a is now the most recent
    limiter.take("c", one); // evicts b
    expect(limiter.size()).toBe(2);
    expect(limiter.take("a", one).ok).toBe(false);
    expect(limiter.take("b", one).ok).toBe(true);
  });

  it("does not refill backwards when the clock jumps back", () => {
    const clock = fixedClock(10_000);
    const limiter = createRateLimiter({ clock });
    const one = { perMinute: 1, burst: 1 };
    limiter.take("a", one);
    clock.set(0);
    expect(limiter.take("a", one).ok).toBe(false);
  });

  it("refuses nonsense limits", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0) });
    expect(() => limiter.take("a", { perMinute: 0, burst: 1 })).toThrow(RangeError);
    expect(() => limiter.take("a", { perMinute: 1, burst: 0.5 })).toThrow(RangeError);
  });
});

describe("rateLimitHeaders", () => {
  it("sends the standard fields, and Retry-After only on a 429", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0) });
    const one = { perMinute: 2, burst: 1 };
    expect(rateLimitHeaders(limiter.take("a", one))).toEqual({
      "ratelimit-limit": "1",
      "ratelimit-remaining": "0",
      "ratelimit-reset": "30",
    });
    expect(rateLimitHeaders(limiter.take("a", one))).toEqual({
      "ratelimit-limit": "1",
      "ratelimit-remaining": "0",
      "ratelimit-reset": "30",
      "retry-after": "30",
    });
  });
});
