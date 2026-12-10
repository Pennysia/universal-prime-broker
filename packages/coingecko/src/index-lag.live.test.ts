/**
 * The index lag, measured (design 4.3, ADR 0003 §3): how old GeckoTerminal's newest trade on
 * the top SOL/USDC pool is when we fetch it (a deep pool trades every few seconds,
 * so that age is the lag), whether the minute candle holding that trade is already served, and whether a
 * trade's `block_number` is the Solana slot (the prior-trade method compares it with the
 * fill's slot). Keyless and read-only: three GeckoTerminal calls and one public RPC getSlot.
 * Results are recorded in NOTES.md as shapes and bounds, never as values (ADR 0004). The pool
 * must be found at run time: a pinned pool can be quiet, and its newest trade then says
 * nothing about the lag (seen 2026-12-11).
 */

import { E18, type Mint, mint, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { TimerHandle } from "@upb/core/model/runtime";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { createBudget } from "./budget";
import { createCall } from "./call";
import { fetchCandles, INTERVAL_MS } from "./endpoints/ohlcv";
import { parsePools, poolsRequest } from "./endpoints/pools";
import { type PoolTrade, parseTrades, tradesRequest } from "./endpoints/trades";
import { planProfile } from "./plan";
import { tradePrice } from "./reference/prior-trade";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const RPC = "https://api.mainnet-beta.solana.com";
/** Solana makes a slot about every 400 ms; allow 10 minutes of drift. */
const SLOT_TOLERANCE = 1_500n;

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
  budget: createBudget(profile.budget, { clock, timers }),
  http: { fetch, clock, timers, log: captureLog() },
});

describe.skipIf(!live())("GeckoTerminal index lag (live)", () => {
  let pool = "";
  let newest: PoolTrade | undefined;
  let fetchedAt = 0;

  it("finds a deep SOL/USDC pool", async () => {
    const result = await call(poolsRequest(SOL), "interactive");
    const pools = result.ok ? parsePools(result.json) : null;
    // GeckoTerminal ranks a mint's pools by liquidity and volume: the first SOL/USDC one.
    pool =
      pools?.find(
        (p) => (p.base === SOL && p.quote === USDC) || (p.base === USDC && p.quote === SOL),
      )?.address ?? "";
    expect(pool).not.toBe("");
  });

  it("the newest indexed trade is younger than INDEX_LAG_MS", async ({ annotate }) => {
    const result = await call(tradesRequest({ pool }), "interactive");
    expect(result.ok ? "ok" : result.reason).toBe("ok");
    const trades = result.ok ? parseTrades(result.json) : null;
    expect(trades).not.toBeNull();
    newest = trades?.at(-1);
    fetchedAt = result.ok ? result.fetchedAt : 0;
    const lag = fetchedAt - (newest?.at ?? 0);
    await annotate(
      `newest trade ${Math.round(lag / 1000)} s old at fetch, ${trades?.length} trades`,
    );
    expect(lag).toBeGreaterThanOrEqual(0);
    expect(lag).toBeLessThan(INDEX_LAG_MS);
  });

  it("block_number is the Solana slot", async ({ annotate }) => {
    const response = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [] }),
    });
    const body = (await response.json()) as { result?: number };
    expect(typeof body.result).toBe("number");
    const slot = BigInt(body.result ?? 0);
    const gap = slot - (newest?.slot ?? 0n);
    await annotate(`rpc slot − trade block_number = ${gap}`);
    expect(gap >= 0n && gap < SLOT_TOLERANCE).toBe(true);
  });

  it("the minute candle holding the newest trade is served and spans its price", async ({
    annotate,
  }) => {
    const trade = newest;
    expect(trade).toBeDefined();
    if (trade === undefined) return;
    const query = {
      pool,
      timeframe: "minute",
      currency: "token",
      token: SOL,
      beforeMs: clock.now(),
      limit: 5,
    } as const;
    const result = await fetchCandles(call, query, "interactive");
    expect(result.ok ? "ok" : result.reason).toBe("ok");
    const start = Math.floor(trade.at / INTERVAL_MS.minute) * INTERVAL_MS.minute;
    const candle = result.ok ? result.value.candles.find((c) => c.start === start) : undefined;
    await annotate(
      `candle for the newest trade's minute: ${candle === undefined ? "absent" : "present"}`,
    );
    expect(candle).toBeDefined();
    const quote = result.ok ? result.value.quote : "usd";
    const price = quote === "usd" ? null : tradePrice(trade, SOL, quote as Mint);
    expect(price).not.toBeNull();
    // Within 0.1 % of the candle's range: amounts are rounded by the indexer.
    const slack = (candle?.high ?? 0n) / 1000n;
    expect((price ?? 0n) + slack).toBeGreaterThanOrEqual(candle?.low ?? E18);
    expect((price ?? 0n) - slack).toBeLessThanOrEqual(candle?.high ?? 0n);
  });
});
