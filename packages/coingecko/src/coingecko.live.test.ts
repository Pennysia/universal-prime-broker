/**
 * Keyless live checks against CoinGecko and GeckoTerminal (read-only, no key). They pin the
 * facts the code relies on: price by mint with last_updated_at, minute candles stamped at the
 * period start with the requested token as meta.base, USDC through SOL/USDC near $1, the pair
 * candle with currency=token, and the on-chain price's missing timestamp. Five calls in all
 * (one coin host, four GeckoTerminal). Keyless GeckoTerminal rate-limits within seconds
 * (spike F2; both runs on 2026-12-11 met a 429 on a later call), so the on-chain price goes
 * first. The SOL/USDC pool is discovered at run time. No values are stored (see NOTES.md).
 */
import { mint, unixMs } from "@upb/core/model/amount";
import type { TimerHandle } from "@upb/core/model/runtime";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { createBudget } from "./budget";
import { createCall } from "./call";
import { fetchCandles } from "./endpoints/ohlcv";
import { onchainPriceRequest, parseOnchainPrice } from "./endpoints/onchain-price";
import { parsePools, poolsRequest } from "./endpoints/pools";
import { fetchSimplePrices } from "./endpoints/simple-price";
import { planProfile } from "./plan";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const MIN = 60_000;

const clock = { now: () => unixMs(Date.now()) };
const timers = {
  setTimeout: (fn: () => void, ms: number): TimerHandle => setTimeout(fn, ms),
  clearTimeout: (h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn: () => void, ms: number): TimerHandle => setInterval(fn, ms),
  clearInterval: (h: TimerHandle) => clearInterval(h as ReturnType<typeof setInterval>),
};
const profile = planProfile("keyless");
const call = createCall({
  plan: () => ({ state: "resolved", profile, resolvedAt: clock.now() }),
  key: null,
  // Room for this file's calls without waiting; the real keyless budget is 4/min.
  budget: createBudget({ perMinute: 6, perDay: null }, { clock, timers }),
  http: { fetch, clock, timers, log: captureLog() },
});

const near = (value: bigint, target: bigint, tolerance: number) => {
  const ratio = Number((value * 1_000_000n) / target) / 1_000_000;
  return Math.abs(ratio - 1) <= tolerance;
};

const why = (result: { ok: boolean; reason?: string }) => (result.ok ? "ok" : result.reason);

describe.skipIf(!live())("CoinGecko keyless (live)", () => {
  let pool = "";
  let solUsd = 0n;

  it("prices a mint with last_updated_at as observedAt", async () => {
    const result = await fetchSimplePrices(
      call,
      [SOL],
      profile.maxAddressesPerPriceCall,
      "interactive",
    );
    expect(why(result)).toBe("ok");
    const price = result.ok ? result.value.prices.get(SOL) : undefined;
    solUsd = price?.value.value ?? 0n;
    expect(price?.value.quote).toBe("usd");
    expect(price?.observedAt).not.toBeNull();
    expect(clock.now() - (price?.observedAt ?? 0)).toBeLessThan(30 * MIN);
  });

  it("the on-chain simple price has no timestamp field: observedAt stays null", async () => {
    const result = await call(onchainPriceRequest([SOL, USDC]), "interactive");
    expect(why(result)).toBe("ok");
    const json = result.ok ? result.json : null;
    expect(JSON.stringify(json)).not.toMatch(/updated|timestamp|_at"/i);
    const parsed = parseOnchainPrice(json, [SOL, USDC], clock.now());
    expect(parsed?.size).toBe(2);
    expect([...(parsed?.values() ?? [])].every((p) => p.observedAt === null)).toBe(true);
  });
  it("finds a SOL/USDC pool among SOL's pools (ids stripped of the network prefix)", async () => {
    const result = await call(poolsRequest(SOL), "interactive");
    expect(why(result)).toBe("ok");
    const pools = result.ok ? parsePools(result.json) : null;
    const found = pools?.find(
      (p) => (p.base === SOL && p.quote === USDC) || (p.base === USDC && p.quote === SOL),
    );
    expect(found).toBeDefined();
    pool = found?.address ?? "";
  });

  it("USDC through SOL/USDC is within 1 % of $1", async () => {
    const query = {
      pool,
      timeframe: "minute",
      currency: "usd",
      token: USDC,
      beforeMs: clock.now(),
      limit: 5,
    } as const;
    const result = await fetchCandles(call, query, "interactive");
    expect(why(result)).toBe("ok");
    const close = result.ok ? result.value.candles.at(-1)?.close : undefined;
    expect(result.ok && result.value.base).toBe(USDC);
    expect(near(close ?? 1n, 10n ** 18n, 0.01)).toBe(true);
  });

  it("currency=token: stamps are period starts, SOL is meta.base, close near SOL's USD price", async () => {
    const now = clock.now();
    const query = {
      pool,
      timeframe: "minute",
      currency: "token",
      token: SOL,
      beforeMs: now,
      limit: 5,
    } as const;
    const result = await fetchCandles(call, query, "interactive");
    expect(why(result)).toBe("ok");
    const series = result.ok ? result.value : null;
    expect(series?.base).toBe(SOL);
    expect(series?.quote).toBe(USDC);
    const newest = series?.candles.at(-1);
    expect((newest?.start ?? 1) % MIN).toBe(0);
    // The open minute is returned (spike F3): its start is in the past and recent.
    expect(newest?.start ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(now);
    expect(now - (newest?.start ?? 0)).toBeLessThan(3 * MIN);
    expect(near(newest?.close ?? 1n, solUsd > 0n ? solUsd : 2n, 0.02)).toBe(true);
  });
});
