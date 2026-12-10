import { mint, priceE18, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import type { Candle, CandleSeries, Timeframe } from "../types";
import { bandFromCandles, CANDLE_BAND_FLOOR, candleMethod, selectReference } from "./select";

const SOL = mint("So11111111111111111111111111111111111111112");
const NOON = 1_796_904_000_000;
const E18 = 10n ** 18n;
const MIN = 60_000;
/** A fill 20 s into the noon minute, priced long after (everything final). */
const FILL = unixMs(NOON + 20_000);
const LATE = NOON + 10 * MIN + INDEX_LAG_MS;

const c = (start: number, low: number, high: number, close = (low + high) / 2): Candle => ({
  start: unixMs(start),
  open: priceE18(BigInt(close) * E18),
  high: priceE18(BigInt(high) * E18),
  low: priceE18(BigInt(low) * E18),
  close: priceE18(BigInt(close) * E18),
});

const series = (
  candles: Candle[],
  fetchedAt = LATE,
  timeframe: Timeframe = "minute",
): CandleSeries => ({
  query: { pool: "p", timeframe, currency: "usd", token: SOL, beforeMs: FILL, limit: 20 },
  base: SOL,
  quote: "usd",
  candles,
  fetchedAt: unixMs(fetchedAt),
});

describe("selectReference", () => {
  it("uses the last candle closed by the block time and excludes the one containing it", () => {
    const s = series([c(NOON - 2 * MIN, 98, 100), c(NOON - MIN, 99, 101), c(NOON, 50, 150)]);
    const got = selectReference(s, { blockTime: FILL });
    expect(got.ok && got.candle.start).toBe(NOON - MIN);
    expect(got.ok && got.ageUpperS).toBe(80);
    expect(got.ok && got.window).toEqual({ from: FILL - 180_000, to: FILL });
  });

  it("boundary: a candle ending exactly at the block time is closed", () => {
    const s = series([c(NOON - MIN, 99, 101), c(NOON, 100, 102)]);
    const at = selectReference(s, { blockTime: unixMs(NOON + MIN) });
    expect(at.ok && at.candle.start).toBe(NOON);
    const before = selectReference(s, { blockTime: unixMs(NOON + MIN - 1_000) });
    expect(before.ok && before.candle.start).toBe(NOON - MIN);
  });

  it("is pending until every candle that could close by the block time is final", () => {
    const candles = [c(NOON - MIN, 99, 101)];
    expect(selectReference(series(candles, NOON + INDEX_LAG_MS - 1), { blockTime: FILL })).toEqual({
      ok: false,
      reason: "pending",
    });
    expect(selectReference(series(candles, NOON + INDEX_LAG_MS), { blockTime: FILL }).ok).toBe(
      true,
    );
  });

  it("a gap ages the reference; beyond the maximum age it is stale", () => {
    const gap = series([c(NOON - 2 * MIN, 99, 101)]);
    expect(selectReference(gap, { blockTime: FILL })).toMatchObject({ ok: true, ageUpperS: 140 });
    const stale = series([c(NOON - 3 * MIN, 99, 101)]);
    expect(selectReference(stale, { blockTime: FILL })).toEqual({ ok: false, reason: "stale" });
    expect(selectReference(series([c(NOON, 99, 101)]), { blockTime: FILL })).toEqual({
      ok: false,
      reason: "no_candle",
    });
  });

  it("band: half the window's range over the close, rounded up, floored at 10 bps", () => {
    const s = series([c(NOON - 2 * MIN, 99, 100, 100), c(NOON - MIN, 100, 101, 100)]);
    // (101 − 99) / 100 / 2 = 1 % = 10,000 centi-bps.
    expect(selectReference(s, { blockTime: FILL })).toMatchObject({ bandCentiBps: 10_000n });
    const tight = [c(NOON - MIN, 1_000_000, 1_000_001, 1_000_000)];
    const close = priceE18(BigInt(1_000_000) * E18);
    expect(bandFromCandles(tight, close, "usd_1m").band).toBe(CANDLE_BAND_FLOOR);
  });

  it("band rounds up when the division is not exact (wider is the safe side)", () => {
    // (3 − 2) / 3 / 2 = 1/6 = 166,666.67 centi-bps → 166,667.
    const odd = [c(NOON - MIN, 2, 3, 3)];
    expect(bandFromCandles(odd, priceE18(3n * E18), "pair_1m").band).toBe(166_667n);
  });

  it("a thin window is widened once, then has no band", () => {
    // One flat candle in the 3-minute window, a different price 5 minutes back.
    const widened = series([c(NOON - 6 * MIN, 90, 110, 100), c(NOON - MIN, 100, 100, 100)]);
    const w = selectReference(widened, { blockTime: FILL });
    expect(w.ok && w.bandCentiBps).toBe(100_000n);
    expect(w.ok && w.window.from).toBe(FILL - 540_000);
    const thin = series([c(NOON - MIN, 100, 100, 100)]);
    const t = selectReference(thin, { blockTime: FILL });
    expect(t).toMatchObject({ ok: true, bandCentiBps: null, distinctPrices: 1 });
  });

  it("a deep pool's window still flat after widening gets the floor (0006, rule 5)", () => {
    const flat = (n: number) =>
      Array.from({ length: n }, (_, i) => c(NOON - (n - i) * MIN, 100, 100, 100));
    // Three flat minutes in the 3-minute window: widened to 9 minutes, still one price.
    const deep = selectReference(series(flat(3)), { blockTime: FILL, deepPool: true });
    expect(deep).toMatchObject({ ok: true, bandCentiBps: CANDLE_BAND_FLOOR, distinctPrices: 1 });
    expect(deep.ok && deep.window.from).toBe(FILL - 540_000);
    // The same window without the reserve guard's word stays thin.
    const unknown = selectReference(series(flat(3)), { blockTime: FILL });
    expect(unknown).toMatchObject({ ok: true, bandCentiBps: null, distinctPrices: 1 });
    // Too few candles, even widened: thin.
    const few = selectReference(series(flat(2)), { blockTime: FILL, deepPool: true });
    expect(few).toMatchObject({ ok: true, bandCentiBps: null, distinctPrices: 1 });
    // A different price in the widened window gives the measured band, not the floor.
    const varied = series([c(NOON - 6 * MIN, 90, 110, 100), ...flat(3)]);
    const v = selectReference(varied, { blockTime: FILL, deepPool: true });
    expect(v.ok && v.bandCentiBps).toBe(100_000n);
  });

  it("a deep pool's flat window is widened once before it may take the floor", () => {
    // Block time on a minute boundary: three flat closed candles in the 3-minute window alone,
    // a different price in the widened one. The floor needs a window still flat after widening.
    const at = unixMs(NOON + MIN);
    const flat = [c(NOON - 2 * MIN, 100, 100), c(NOON - MIN, 100, 100), c(NOON, 100, 100)];
    const m = series([c(NOON - 6 * MIN, 90, 110, 100), ...flat]);
    const got = selectReference(m, { blockTime: at, deepPool: true });
    expect(got).toMatchObject({ ok: true, bandCentiBps: 100_000n, distinctPrices: 3 });
    expect(got.ok && got.window.from).toBe(at - 540_000);
    // Second candles: flat for the last 10 s, a wide candle 20 s earlier.
    const S = 1_000;
    const ten = Array.from({ length: 10 }, (_, i) => c(FILL - (10 - i) * S, 100, 100));
    const s = series([c(FILL - 20 * S, 95, 105, 100), ...ten], LATE, "second");
    const sec = selectReference(s, { blockTime: FILL, deepPool: true });
    expect(sec).toMatchObject({ ok: true, bandCentiBps: 50_000n, distinctPrices: 3 });
    expect(sec.ok && sec.window.from).toBe(FILL - 30 * S);
  });

  it("names the candle method a series serves", () => {
    const q = series([]).query;
    expect(candleMethod(q)).toBe("usd_1m");
    expect(candleMethod({ ...q, currency: "token" })).toBe("pair_1m");
    expect(candleMethod({ ...q, timeframe: "second" })).toBe("usd_1s");
    expect(candleMethod({ ...q, currency: "token", timeframe: "second" })).toBe("pair_1s");
  });

  it("second candles use a 10 s window and a 30 s maximum age", () => {
    const S = 1_000;
    const s = series(
      [c(FILL - 3 * S, 99, 100, 100), c(FILL - 2 * S, 100, 101, 100), c(FILL, 1, 1000, 500)],
      LATE,
      "second",
    );
    const got = selectReference(s, { blockTime: FILL });
    expect(got).toMatchObject({ ok: true, ageUpperS: 2, bandCentiBps: 10_000n });
    expect(got.ok && got.window.from).toBe(FILL - 10 * S);
    const old = series([c(FILL - 31 * S, 99, 101)], LATE, "second");
    expect(selectReference(old, { blockTime: FILL })).toEqual({ ok: false, reason: "stale" });
  });
});
