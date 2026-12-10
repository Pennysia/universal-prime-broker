import { describe, expect, it } from "vitest";
import { type UnixMs, unixMs } from "./model/amount";
import { MAX_AGE_MS, type Observed } from "./model/observed";
import { ageMs, MAX_FUTURE_SKEW_MS, usable } from "./observed";

// Core may not import the testkit; a fixed instant plays the clock.
const NOW = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));

function seen(observedAt: number | null): Observed<string> {
  return {
    value: "x",
    source: { id: "coingecko", endpoint: "simple token price" },
    observedAt: observedAt === null ? null : (observedAt as UnixMs),
    fetchedAt: NOW,
  };
}

describe("ageMs", () => {
  it("is now − observedAt, and null when the source gives no time", () => {
    expect(ageMs(seen(NOW - 14_000), NOW)).toBe(14_000);
    expect(ageMs(seen(NOW + 2_000), NOW)).toBe(-2_000);
    expect(ageMs(seen(null), NOW)).toBeNull();
  });
});

describe("usable", () => {
  const gate = MAX_AGE_MS.shopGate;

  it.each([
    ["fresh", NOW - 1_000, true],
    ["exactly at the limit", NOW - gate, true],
    ["1 ms past the limit", NOW - gate - 1, false],
    ["slightly ahead (clock skew)", NOW + 5_000, true],
    ["at the skew limit", NOW + MAX_FUTURE_SKEW_MS, true],
    ["too far ahead", NOW + MAX_FUTURE_SKEW_MS + 1, false],
  ])("%s → %s", (_name, observedAt, expected) => {
    expect(usable(seen(observedAt), NOW, gate)).toBe(expected);
  });

  it("is never true for an unknown age or a missing value", () => {
    expect(usable(seen(null), NOW, gate)).toBe(false);
    expect(usable(seen(null), NOW, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(usable(null, NOW, gate)).toBe(false);
  });

  it("applies each consumer's own row", () => {
    const fourMinutes = seen(NOW - 4 * 60_000);
    expect(usable(fourMinutes, NOW, MAX_AGE_MS.shopGate)).toBe(false);
    expect(usable(fourMinutes, NOW, MAX_AGE_MS.shopDisplay)).toBe(true);
    expect(usable(fourMinutes, NOW, MAX_AGE_MS.feeConversion)).toBe(true);
  });
});
