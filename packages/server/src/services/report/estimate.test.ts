import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CgCounters } from "@upb/coingecko/types";
import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  plannedCalls,
  refinedCalls,
  remainingDayBudget,
  shrinkToBudget,
  upfrontEstimate,
} from "./estimate";
import { REPORT_LIMITS } from "./request";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");

const counters = (dayRemaining: number | null): CgCounters[] => [
  { host: "coins", calls: 0, rateLimited: 0, errors: 0, minuteRemaining: 60, dayRemaining: 999 },
  { host: "onchain", calls: 0, rateLimited: 0, errors: 0, minuteRemaining: 60, dayRemaining },
];

describe("shrinkToBudget", () => {
  it.each([
    [10, null, 10],
    [50, 300, 50],
    [50, 200, 50],
    [50, 199, 49],
    [50, 100, 25],
    [50, 7, 1],
    [50, 3, 0],
    [50, 0, 0],
    [200, 15_000, 200],
    [200, 401, 100],
  ])("limit %i with %s calls left → %i swaps", (max, left, swaps) => {
    expect(shrinkToBudget(max, left)).toBe(swaps);
    if (left !== null) expect(plannedCalls(swaps)).toBeLessThanOrEqual(left);
  });
});

describe("remainingDayBudget", () => {
  it("is unlimited keyless (no day cap)", () => {
    expect(remainingDayBudget(PLAN_PROFILES.keyless, counters(null))).toBeNull();
    expect(remainingDayBudget(PLAN_PROFILES.keyless, [])).toBeNull();
  });

  it("reads the on-chain host on a capped plan minus the 25 % interactive reserve", () => {
    // Demo perDay=300 reserves 75 calls for interactive Shop traffic.
    expect(remainingDayBudget(PLAN_PROFILES.demo, counters(120))).toBe(45);
    expect(remainingDayBudget(PLAN_PROFILES.demo, counters(75))).toBe(0);
    // Analyst perDay=15_000 reserves 3_750 calls for interactive Shop traffic.
    expect(remainingDayBudget(PLAN_PROFILES.analyst, counters(3_750))).toBe(0);
    expect(remainingDayBudget(PLAN_PROFILES.analyst, counters(3_760))).toBe(10);
  });

  it("fails closed to 0 when a capped plan has no counter", () => {
    expect(remainingDayBudget(PLAN_PROFILES.demo, [])).toBe(0);
    expect(remainingDayBudget(PLAN_PROFILES.demo, counters(null))).toBe(0);
  });
});

describe("upfrontEstimate", () => {
  it.each([
    ["keyless", null, 10, 40],
    ["demo", 300, 50, 200],
    ["demo", 115, 10, 40],
    ["demo", 79, 1, 4],
    ["demo", 78, 0, 0],
    ["demo", 75, 0, 0],
    ["demo", 2, 0, 0],
    ["analyst", 15_000, 200, 800],
    ["analyst", 3_750, 0, 0],
  ] as const)("%s with %s left: %i swaps, %i calls", (plan, left, swaps, calls) => {
    const profile = PLAN_PROFILES[plan];
    const got = upfrontEstimate(profile, REPORT_LIMITS[plan], counters(left));
    expect(got).toEqual({ swaps, calls });
  });
});

describe("refinedCalls", () => {
  const T0 = Date.UTC(2026, 11, 9, 1, 0, 30);
  const fills = [0, 10, 20].map((m) => ({
    sell: SOL,
    buy: USDC,
    blockTime: unixMs(T0 + m * 60_000),
  }));

  it("shares one final cell per leg once the fills are old", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 10, 12, 0, 0));
    // 2 pools calls + one pair and one USD query for the whole 12 h cell.
    expect(refinedCalls(fills, PLAN_PROFILES.demo, clock.now())).toBe(4);
  });

  it("needs a short bucket per fill while the cell is still filling", () => {
    const clock = fixedClock(T0 + 25 * 60_000);
    // 2 pools calls + (pair + USD) × three 10-minute buckets.
    expect(refinedCalls(fills, PLAN_PROFILES.demo, clock.now())).toBe(8);
  });

  it("adds one pools call per new mint", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 10, 12, 0, 0));
    const more = [...fills, { sell: USDC, buy: BONK, blockTime: unixMs(T0) }];
    expect(refinedCalls(more, PLAN_PROFILES.demo, clock.now())).toBe(7);
  });
});
