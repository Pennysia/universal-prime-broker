import { mint, priceE18, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import type { Candle, CandleSeries } from "../types";
import { type OwnSwap, selectAvoidingOwnTrades } from "./own-trades";

const SOL = mint("So11111111111111111111111111111111111111112");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const E18 = 10n ** 18n;

const c = (start: number, low: bigint, high: bigint): Candle => ({
  start: unixMs(start),
  open: priceE18(low * E18),
  high: priceE18(high * E18),
  low: priceE18(low * E18),
  close: priceE18(high * E18),
});

/**
 * Back-to-back own buys of JUP with SOL: A at 11:59:10, B (the fill) at 12:00:20. A pushed the
 * 11:59 candle up; the 11:58 candle is untouched.
 */
const series: CandleSeries = {
  query: {
    pool: "p",
    timeframe: "minute",
    currency: "token",
    token: SOL,
    beforeMs: unixMs(NOON),
    limit: 20,
  },
  base: SOL,
  quote: JUP,
  candles: [
    c(NOON - 4 * MIN, 199n, 201n),
    c(NOON - 3 * MIN, 199n, 200n),
    c(NOON - 2 * MIN, 200n, 201n),
    c(NOON - MIN, 200n, 210n),
  ],
  fetchedAt: unixMs(NOON + 10 * MIN + INDEX_LAG_MS),
};
const FILL = { signature: "B", blockTime: unixMs(NOON + 20_000), mints: [SOL, JUP] };
const own = (signature: string, at: number, mints = [SOL, JUP]): OwnSwap => ({
  signature,
  blockTime: unixMs(at),
  mints,
});

describe("selectAvoidingOwnTrades", () => {
  it("without own trades in the window, uses the last closed candle", () => {
    const got = selectAvoidingOwnTrades(series, FILL, [own("B", FILL.blockTime)]);
    expect(got.steppedBackFrom).toBeNull();
    expect(got.ownTradeInWindow).toBe(false);
    expect(got.selection.ok && got.selection.candle.start).toBe(NOON - MIN);
  });

  it("steps back before an own buy in the window, within the maximum age", () => {
    const got = selectAvoidingOwnTrades(series, FILL, [own("A", NOON - 50_000)]);
    expect(got.steppedBackFrom).toBe("A");
    expect(got.ownTradeInWindow).toBe(false);
    expect(got.selection).toMatchObject({ ok: true, ageUpperS: 140 });
    expect(got.selection.ok && got.selection.candle.start).toBe(NOON - 2 * MIN);
    expect(got.selection.ok && got.selection.window.to).toBe(NOON - 50_000);
  });

  it("looks again after a step: an earlier own swap in the new window is caught", () => {
    // A is in the first window; Z only in the window after stepping back before A. Stepping
    // back before Z would exceed 180 s, so the row is flagged and the band covers Z's move.
    const got = selectAvoidingOwnTrades(series, FILL, [
      own("A", NOON - 20_000),
      own("Z", NOON - 170_000),
    ]);
    expect(got.ownTradeInWindow).toBe(true);
    expect(got.selection.ok && got.selection.window.from).toBe(NOON - 170_000 - MIN);
    const onlyA = selectAvoidingOwnTrades(series, FILL, [own("A", NOON - 20_000)]);
    expect(onlyA.steppedBackFrom).toBe("A");
    expect(onlyA.selection.ok && onlyA.selection.window.from).toBe(NOON - 200_000);
  });

  it("flags and widens when stepping back would exceed the maximum age", () => {
    const got = selectAvoidingOwnTrades(series, FILL, [own("A", NOON - 130_000)]);
    expect(got.ownTradeInWindow).toBe(true);
    expect(got.steppedBackFrom).toBeNull();
    expect(got.selection.ok && got.selection.candle.start).toBe(NOON - MIN);
    expect(got.selection.ok && got.selection.window.from).toBe(NOON - 130_000 - MIN);
  });

  it("ignores own swaps on other mints and those after the fill", () => {
    const got = selectAvoidingOwnTrades(series, FILL, [
      own("X", NOON - 50_000, [BONK]),
      own("Y", NOON + 30_000),
    ]);
    expect(got.steppedBackFrom).toBeNull();
    expect(got.ownTradeInWindow).toBe(false);
  });
});
