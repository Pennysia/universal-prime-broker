import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { MultiRangeChart } from "./MultiRangeChart";
import { TradingViewChart } from "./TradingViewChart";
import { computeBollinger, computeEma, computeSma } from "./tv-indicators";
import type { CandlePoint, TokenChartResponse } from "./types";
import { parseStoredEngine } from "./useChartData";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const NOW_MS = Date.UTC(2026, 11, 12, 12, 0, 0) as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

function makeCandles(count: number): CandlePoint[] {
  return Array.from({ length: count }, (_, i) => {
    const base = 100 + i * 1.5;
    return {
      t: NOW_MS - (count - 1 - i) * 900_000,
      o: base,
      h: base + 2,
      l: base - 1,
      c: base + 1,
      v: 100_000 + i * 5_000,
    };
  });
}

describe("TradingView technical indicators", () => {
  it("computes SMA, EMA, and Bollinger Bands accurately with null warmup bars", () => {
    const candles = makeCandles(25);
    const sma5 = computeSma(candles, 5);
    expect(sma5.slice(0, 4)).toEqual([null, null, null, null]);
    // First 5 closes: 101, 102.5, 104, 105.5, 107 -> mean 104.0
    expect(sma5[4]).toBeCloseTo(104, 6);

    const ema9 = computeEma(candles, 9);
    expect(ema9.slice(0, 8)).toEqual(Array(8).fill(null));
    expect(ema9[8]).toBeCloseTo(107, 6);
    const k = 2 / 10;
    const expectedNext = (candles[9]?.c ?? 0) * k + 107 * (1 - k);
    expect(ema9[9]).toBeCloseTo(expectedNext, 6);

    const bb = computeBollinger(candles, 20, 2);
    expect(bb.mid[18]).toBeNull();
    expect(bb.mid[19]).not.toBeNull();
    expect((bb.upper[19] ?? 0) > (bb.mid[19] ?? 0)).toBe(true);
    expect((bb.lower[19] ?? 0) < (bb.mid[19] ?? 0)).toBe(true);

    // Short array fails closed cleanly to all-nulls.
    expect(computeEma(candles.slice(0, 4), 9)).toEqual([null, null, null, null]);
    expect(computeBollinger(candles.slice(0, 10), 20, 2).mid).toEqual(Array(10).fill(null));
  });

  it("parses stored chart engine safely", () => {
    expect(parseStoredEngine(null)).toBe("pennysia");
    expect(parseStoredEngine("tradingview")).toBe("tradingview");
    expect(parseStoredEngine("unknown")).toBe("pennysia");
  });
});

describe("TradingViewChart and MultiRangeChart engine toggle", () => {
  it("renders OHLCV legend, EMA/MA/BB toggles, candlesticks, indicator paths, zoom, and zero inline styles", () => {
    const candles = makeCandles(30);
    const html = markup(<TradingViewChart symbol="SOL" range="1D" candles={candles} />);
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("SOL/USD · 1D");
    for (const ind of ["EMA 9", "EMA 21", "MA 50", "BB"]) {
      expect(html).toContain(`>${ind}<`);
    }
    expect(html).toContain("#26a69a");
    expect(html).toContain("#2962ff");
    expect(html).toContain("#ff9800");
    expect(html).toContain('aria-label="Zoom in"');
    expect(html).toContain('aria-label="Zoom out"');
    expect(html).toContain("<path");
    expect(html).toContain("<rect");
  });

  it("toggles cleanly between Pennysia and TradingView modes in MultiRangeChart", () => {
    const sample: TokenChartResponse = {
      mint: SOL_MINT,
      range: "1D",
      poolAddress: null,
      candles: makeCandles(24),
      source: "geckoterminal",
      observedAt: NOW_MS,
      reason: null,
    };

    const pennysiaHtml = markup(
      <MultiRangeChart mint={SOL_MINT} symbol="SOL" initialData={sample} />,
    );
    expect(pennysiaHtml).toContain(">Pennysia</button>");
    expect(pennysiaHtml).toContain(">TradingView</button>");
    expect(pennysiaHtml).toContain('aria-label="Dot matrix chart"');
    expect(pennysiaHtml).toContain("Market cap");

    const tvHtml = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        defaultEngine="tradingview"
        initialData={sample}
      />,
    );
    expect(tvHtml).not.toContain(INLINE_ATTR);
    expect(tvHtml).toContain(">Pennysia</button>");
    expect(tvHtml).toContain(">TradingView</button>");
    expect(tvHtml).toContain("SOL/USD · 1D");
    expect(tvHtml).toContain("EMA 9");
    expect(tvHtml).toContain('aria-label="Show orderbook"');
    expect(tvHtml).not.toContain('aria-label="Dot matrix chart"');
    expect(tvHtml).not.toContain(">Circulation<");
  });
});
