/**
 * How far back 1-second candles reach on Analyst (design 4.2, M1), measured on a deep SOL/USDC
 * pool found at run time: one OHLCV call each at 1, 7 and 30 days before now, plus one pools
 * call. Read-only, keyed by COINGECKO_API_KEY (an Analyst key on the pro host); without it, or
 * without UPB_LIVE=1, the file skips. The result decides how often a report row falls back to
 * minute candles; it is recorded in NOTES.md, never as values (ADR 0004).
 */
import { mint, unixMs } from "@upb/core/model/amount";
import type { Secret, TimerHandle } from "@upb/core/model/runtime";
import { liveKey } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { createBudget } from "./budget";
import { createCall } from "./call";
import { fetchCandles } from "./endpoints/ohlcv";
import { parsePools, poolsRequest } from "./endpoints/pools";
import { planProfile } from "./plan";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const DAY = 86_400_000;
/** A depth counts as reached when the newest candle is this close to before_timestamp. */
const REACH_MS = 10 * 60_000;

const key = liveKey("COINGECKO_API_KEY");
const clock = { now: () => unixMs(Date.now()) };
const timers = {
  setTimeout: (fn: () => void, ms: number): TimerHandle => setTimeout(fn, ms),
  clearTimeout: (h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn: () => void, ms: number): TimerHandle => setInterval(fn, ms),
  clearInterval: (h: TimerHandle) => clearInterval(h as ReturnType<typeof setInterval>),
};
const secret: Secret = {
  reveal: () => key ?? "",
  toString: () => "***",
  toJSON: () => "***",
};
const profile = planProfile("analyst");
const call = createCall({
  plan: () => ({ state: "resolved", profile, resolvedAt: clock.now() }),
  key: secret,
  budget: createBudget({ perMinute: 10, perDay: 10 }, { clock, timers }),
  http: { fetch, clock, timers, log: captureLog() },
});

describe.skipIf(key === null)("Analyst 1-second history depth (live)", () => {
  let pool = "";

  it("finds a SOL/USDC pool", async () => {
    const result = await call(poolsRequest(SOL), "interactive");
    expect(result.ok ? "ok" : result.reason).toBe("ok");
    const pools = result.ok ? parsePools(result.json) : null;
    pool =
      pools?.find(
        (p) => (p.base === SOL && p.quote === USDC) || (p.base === USDC && p.quote === SOL),
      )?.address ?? "";
    expect(pool).not.toBe("");
  });

  for (const days of [1, 7, 30]) {
    it(`second candles ${days} day(s) back`, async ({ annotate }) => {
      const before = unixMs(clock.now() - days * DAY);
      const query = {
        pool,
        timeframe: "second",
        currency: "usd",
        token: SOL,
        beforeMs: before,
        limit: 60,
      } as const;
      const result = await fetchCandles(call, query, "interactive");
      // A plan error here means the key cannot read second candles at all (not Analyst).
      expect(result.ok || result.reason !== "plan_error").toBe(true);
      const newest = result.ok ? result.value.candles.at(-1) : undefined;
      const reached = newest !== undefined && before - newest.start <= REACH_MS;
      await annotate(
        `${days} d: ${result.ok ? `${result.value.candles.length} candles` : result.reason}, ` +
          `reached=${reached}`,
      );
      // One day back is the design's assumption for Analyst reports; deeper is measured only.
      if (days === 1) expect(reached).toBe(true);
    });
  }
});
