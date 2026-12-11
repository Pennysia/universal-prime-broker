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
    expect(() => createRateLimiter({ clock: fixedClock(0), maxKeys: 0 })).toThrow(RangeError);
    expect(() => createRateLimiter({ clock: fixedClock(0), maxPartitions: 0 })).toThrow(RangeError);
  });

  it("isolates route partitions so cheap-route floods cannot evict expensive-route buckets", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0), maxKeys: 3 });
    const strict = { perMinute: 1, burst: 1 };
    const cheap = { perMinute: 60, burst: 20 };

    // Exhaust active clients on expensive routes.
    expect(limiter.take("ip4:198.51.100.1", strict, "GET /api/v1/quote").ok).toBe(true);
    expect(limiter.take("ip4:198.51.100.1", strict, "POST /api/v1/orders").ok).toBe(true);
    expect(limiter.take("ip4:198.51.100.1", strict, "POST /api/v1/reports").ok).toBe(true);

    // Saturate cheap public read routes with many unique client IPs.
    for (let i = 0; i < 50; i++) {
      limiter.take(`ip4:203.0.113.${i}`, cheap, "GET /api/v1/meta");
      limiter.take(`ip4:203.0.113.${i}`, cheap, "GET /api/v1/tokens");
    }

    expect(limiter.size("GET /api/v1/meta")).toBe(3);
    expect(limiter.size("GET /api/v1/tokens")).toBe(3);
    expect(limiter.size("GET /api/v1/quote")).toBe(1);
    expect(limiter.size("POST /api/v1/orders")).toBe(1);
    expect(limiter.size("POST /api/v1/reports")).toBe(1);
    expect(limiter.size()).toBe(9);
    expect(limiter.size("GET /api/v1/nonexistent")).toBe(0);

    // Expensive-route buckets were never evicted and still refuse the client.
    expect(limiter.take("ip4:198.51.100.1", strict, "GET /api/v1/quote").ok).toBe(false);
    expect(limiter.take("ip4:198.51.100.1", strict, "POST /api/v1/orders").ok).toBe(false);
    expect(limiter.take("ip4:198.51.100.1", strict, "POST /api/v1/reports").ok).toBe(false);
  });

  it("keeps the same client's quota independent across routes", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0) });
    const one = { perMinute: 1, burst: 1 };
    expect(limiter.take("ip4:198.51.100.5", one, "GET /api/v1/quote").ok).toBe(true);
    expect(limiter.take("ip4:198.51.100.5", one, "GET /api/v1/quote").ok).toBe(false);
    expect(limiter.take("ip4:198.51.100.5", one, "POST /api/v1/orders").ok).toBe(true);
  });

  it("bounds the number of partitions using LRU", () => {
    const limiter = createRateLimiter({ clock: fixedClock(0), maxKeys: 5, maxPartitions: 2 });
    const one = { perMinute: 1, burst: 1 };
    limiter.take("a", one, "r1");
    limiter.take("a", one, "r2");
    limiter.take("a", one, "r1"); // r1 is now MRU
    limiter.take("a", one, "r3"); // evicts r2
    expect(limiter.size("r1")).toBe(1);
    expect(limiter.size("r2")).toBe(0);
    expect(limiter.size("r3")).toBe(1);
    expect(limiter.take("a", one, "r1").ok).toBe(false);
    expect(limiter.take("a", one, "r2").ok).toBe(true);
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
