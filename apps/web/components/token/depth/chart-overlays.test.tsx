import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { ChartHoverBubble } from "./ChartHoverBubble";
import { buildCandleGeometry, buildOverlayGeometry } from "./chart-geometry";
import {
  alignSeries,
  barAt,
  barDirection,
  barsInView,
  formatOverlay,
  liftDomain,
  parseStoredOverlays,
  VOLUME_LIFT,
} from "./chart-overlays";
import type { CandlePoint, ChartOverlays } from "./types";

const NOW_MS = Date.UTC(2026, 11, 11, 16, 0, 0) as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const CANDLES: readonly CandlePoint[] = [
  { t: NOW_MS - 3_600_000 * 3, o: 140, h: 144, l: 139, c: 142, v: 500_000 },
  { t: NOW_MS - 3_600_000 * 2, o: 142, h: 147, l: 141, c: 146, v: 750_000 },
  { t: NOW_MS - 3_600_000, o: 146, h: 151, l: 145, c: 149.5, v: 920_000 },
  { t: NOW_MS, o: 149.5, h: 155, l: 148, c: 154, v: 1_100_000 },
];

const OVERLAYS_SAMPLE: ChartOverlays = {
  volume: [
    { t: NOW_MS - 3_600_000 * 3, v: 500_000 },
    { t: NOW_MS - 3_600_000 * 2, v: 750_000 },
    { t: NOW_MS - 3_600_000, v: 920_000 },
    { t: NOW_MS, v: 1_100_000 },
  ],
  volumePeriodMs: 3_600_000,
  volumeSource: "geckoterminal",
  marketCap: [
    { t: NOW_MS - 3_600_000 * 3, v: 84_000_000_000 },
    { t: NOW_MS, v: 91_000_000_000 },
  ],
  supply: [
    { t: NOW_MS - 3_600_000 * 3, v: 591_000_000 },
    { t: NOW_MS, v: 591_500_000 },
  ],
};

describe("chart-overlays math and ChartHoverBubble", () => {
  it("defaults to volume on, aligns step and linear series, lifts domains, and classifies volume bars", () => {
    expect(parseStoredOverlays(null)).toEqual(["volume"]);
    expect(parseStoredOverlays("")).toEqual([]);
    expect(parseStoredOverlays("supply,marketCap,bogus")).toEqual(["marketCap", "supply"]);
    expect(liftDomain([100, 200], VOLUME_LIFT)[0]).toBeLessThan(100);
    expect(formatOverlay("marketCap", 101_600_000)).toBe("$102M");
    expect(formatOverlay("supply", 2_240_000)).toBe("2.24M");
    expect(
      alignSeries(
        [0, 50, 100],
        [
          { t: 0, v: 10 },
          { t: 100, v: 20 },
        ],
        0,
        { step: true },
      ),
    ).toEqual([10, 10, 20]);
    expect(
      barsInView(OVERLAYS_SAMPLE.volume ?? [], 3_600_000, NOW_MS - 3_600_000 * 3, NOW_MS).length,
    ).toBeGreaterThanOrEqual(3);
    expect(barAt(OVERLAYS_SAMPLE.volume ?? [], 3_600_000, NOW_MS - 3_600_000 * 2 + 1000)).toBe(
      750_000,
    );
    // Tolerates minor CoinGecko cadence jitter (e.g. 308s gap on 300s period) but still returns null on large gaps.
    const jittered = [
      { t: 0, v: 1_000 },
      { t: 308_000, v: 2_000 },
      { t: 3_600_000, v: 3_000 },
    ];
    expect(barAt(jittered, 300_000, 304_000)).toBe(1_000);
    expect(barAt(jittered, 300_000, 1_800_000)).toBeNull();
    expect(barDirection(CANDLES, NOW_MS - 3_600_000 * 3, NOW_MS)).toBe("up");
  });

  it("builds overlay geometry and renders cursor-tracking ChartHoverBubble with zero inline styles", () => {
    const geom = buildCandleGeometry(CANDLES, false, VOLUME_LIFT);
    const ov = buildOverlayGeometry(
      geom,
      "1D",
      ["marketCap", "supply", "volume", "holders"],
      OVERLAYS_SAMPLE,
    );
    expect(ov.volumeBars.length).toBeGreaterThanOrEqual(3);
    expect(ov.lines.map((l) => l.id)).toEqual(["marketCap", "supply"]);
    expect(ov.notes.holders).toBeDefined();

    const bubbleHtml = markup(
      <svg viewBox="0 0 720 264" role="img" aria-label="Hover bubble test">
        <ChartHoverBubble
          crossX={200}
          crossY={100}
          priceOn={true}
          mode="dots"
          candle={CANDLES[2] as CandlePoint}
          timeLabel="Dec 11, 15:00 UTC"
          changePct={5.28}
          rows={[
            { id: "marketCap", label: "Market cap", value: "$91.0B" },
            { id: "volume", label: "Volume", value: "$920K" },
          ]}
        />
      </svg>,
    );
    expect(bubbleHtml).not.toContain(INLINE_ATTR);
    expect(bubbleHtml).toContain("<foreignObject");
    expect(bubbleHtml).toContain("$149.50");
    expect(bubbleHtml).toContain("+5.28%");
    expect(bubbleHtml).toContain("Market cap");
    expect(bubbleHtml).toContain("$91.0B");
    expect(bubbleHtml).toContain("Volume");
    expect(bubbleHtml).toContain("$920K");
  });
});
