import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { ChangeBadge } from "./Change";
import { CompareChart, normalizeCompareSeries } from "./CompareChart";
import { DotMeter } from "./DotMeter";
import {
  DOT_COLS,
  DOT_LEVELS,
  DOT_ROWS,
  DOT_SCALE,
  DotSpark,
  dotField,
  dotGridForBox,
  dotOpacity,
  dotSize,
  dotY,
} from "./DotSpark";
import {
  buildPriceChartGeometry,
  formatRelativeHours,
  PriceChart,
  sliceChartRange,
} from "./PriceChart";

const INLINE_ATTR_RE = new RegExp(`\\b${"sty"}le\\s*=|\\b${"sty"}le\\s*:`);

function sampleSeries(start: number, step: number, count = 48): number[] {
  return Array.from({ length: count }, (_, i) => start + step * i);
}

describe("dotField and DotSpark", () => {
  it("produces DOT_LEVELS path buckets and a terminal dot inside the 300 × 100 box", () => {
    const result = dotField([100, 102, 101, 105, 108, 107, 112]);
    expect(result.levels).toHaveLength(DOT_LEVELS);
    expect(result.levels[0]).toMatch(/^M[\d.]+ [\d.]+h0/);
    expect(result.end.x).toBeGreaterThan(290);
    expect(result.end.x).toBeLessThanOrEqual(300);
    expect(result.end.y).toBeGreaterThanOrEqual(0);
    expect(result.end.y).toBeLessThanOrEqual(100);
    expect(dotSize(0)).toBeCloseTo(4.4, 5);
    expect(dotSize(DOT_LEVELS - 1)).toBeCloseTo(1.4, 5);
    expect(dotOpacity(0)).toBe(1);
    expect(dotOpacity(1)).toBeCloseTo(0.34, 5);
    expect(dotY(100, 100, 100)).toBe(72);
    expect(dotGridForBox(300, 88)).toEqual({ cols: DOT_COLS, rows: DOT_ROWS, scale: DOT_SCALE });
    expect(dotGridForBox(960, 150)).toEqual({ cols: 173, rows: 34, scale: DOT_SCALE });
  });

  it("renders green for positive change, red for negative, and an empty box when missing", () => {
    const upHtml = markup(<DotSpark values={[10, 11, 12, 13]} change={4.2} size="card" />);
    expect(upHtml).toContain("<svg");
    expect(upHtml).toContain('stroke="var(--chart-up)"');
    expect(upHtml).toContain('vector-effect="non-scaling-stroke"');
    expect(upHtml).toContain('stroke-opacity="0.22"');

    const downHtml = markup(
      <DotSpark values={[13, 12, 11, 10]} change={-3.5} size="mini" label="SOL down" />,
    );
    expect(downHtml).toContain('stroke="var(--chart-down)"');
    expect(downHtml).toContain('aria-label="SOL down"');

    const emptyHtml = markup(<DotSpark values={null} change={null} size="hero" />);
    expect(emptyHtml).not.toContain("<svg");
    expect(emptyHtml).toContain("Chart unavailable");
    expect(emptyHtml).toContain('role="img"');

    const emptyMiniHtml = markup(<DotSpark values={null} change={null} size="mini" />);
    expect(emptyMiniHtml).not.toContain("<svg");
    expect(emptyMiniHtml).not.toContain("Chart unavailable</span>");
    expect(emptyMiniHtml).toContain('aria-label="Chart unavailable"');

    const singlePoint = markup(<DotSpark values={[100]} change={0} />);
    expect(singlePoint).not.toContain("<svg");
    expect(singlePoint).toContain("Chart unavailable");

    const invalidPoints = markup(
      <DotSpark values={[Number.NaN, Number.POSITIVE_INFINITY]} change={0} />,
    );
    expect(invalidPoints).not.toContain("<svg");
    expect(invalidPoints).toContain("Chart unavailable");
  });
});

describe("DotMeter", () => {
  it("renders marks, split, and filled dot rows with token fills", () => {
    const marksHtml = markup(
      <DotMeter count={4} marks={["up", "up", "flat", "down"]} label="2 up, 1 down" />,
    );
    expect(marksHtml).toContain('aria-label="2 up, 1 down"');
    expect(marksHtml.match(/fill="var\(--chart-up\)"/g)).toHaveLength(2);
    expect(marksHtml.match(/fill="var\(--border-strong\)"/g)).toHaveLength(1);
    expect(marksHtml.match(/fill="var\(--chart-down\)"/g)).toHaveLength(1);

    const splitHtml = markup(<DotMeter count={10} split={60} label="60% buy" />);
    expect(splitHtml.match(/fill="var\(--chart-up\)"/g)).toHaveLength(6);
    expect(splitHtml.match(/fill="var\(--chart-down\)"/g)).toHaveLength(4);

    const filledHtml = markup(<DotMeter count={5} filled={3} tone="neutral" label="3 of 5" />);
    expect(filledHtml.match(/fill="var\(--ink-2\)"/g)).toHaveLength(3);
    expect(filledHtml.match(/fill="var\(--border-strong\)"/g)).toHaveLength(2);
  });
});

describe("ChangeBadge", () => {
  it("renders positive, negative, neutral zero, and null states in pill and arrow variants", () => {
    const upPill = markup(<ChangeBadge value={4.21} variant="pill" />);
    expect(upPill).toContain("▲");
    expect(upPill).toContain("4.21%");
    expect(upPill).toContain("up");

    const downArrow = markup(<ChangeBadge value={-1.08} variant="arrow" period="24h" />);
    expect(downArrow).toContain("▼");
    expect(downArrow).toContain("1.08%");
    expect(downArrow).toContain("down");
    expect(downArrow).toContain("24h");

    const zero = markup(<ChangeBadge value={0.001} />);
    expect(zero).toContain("0.00%");
    expect(zero).not.toContain("▲");
    expect(zero).not.toContain("▼");

    const missing = markup(<ChangeBadge value={null} />);
    expect(missing).toContain("—");
  });
});

describe("PriceChart", () => {
  it("slices 1D to 25 points, formats relative hours, and projects smooth geometry", () => {
    const data = sampleSeries(100, 1, 72);
    expect(sliceChartRange(data, "1D")).toHaveLength(25);
    expect(sliceChartRange(data, "7D")).toHaveLength(72);
    expect(sliceChartRange(null, "1D")).toBeNull();

    expect(formatRelativeHours(0)).toBe("Now");
    expect(formatRelativeHours(14)).toBe("14h ago");
    expect(formatRelativeHours(72)).toBe("3d ago");
    expect(formatRelativeHours(30)).toBe("1d 6h ago");

    const geom = buildPriceChartGeometry([100, 105, 102, 110]);
    expect(geom.min).toBe(100);
    expect(geom.max).toBe(110);
    expect(geom.points).toHaveLength(4);
    expect(geom.linePath).toMatch(/^M/);
    expect(geom.areaPath).toMatch(/Z$/);
  });

  it("renders interactive SVG price chart with tabs and honest empty state", () => {
    const html = markup(
      <PriceChart
        symbol="SOL"
        sparkline7d={sampleSeries(120, 0.5, 48)}
        currentPriceUsd={143.5}
        change24hPct={4.21}
      />,
    );
    expect(html).toContain("$143.50");
    expect(html).toContain("4.21%");
    expect(html).toContain("Now");
    expect(html).toContain('role="tablist"');
    expect(html).toContain(">1D<");
    expect(html).toContain(">7D<");
    expect(html).toContain('stroke="var(--chart-up)"');
    expect(html).toContain('fill-opacity="0.12"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain("High ");
    expect(html).toContain("Low ");

    const emptyHtml = markup(<PriceChart symbol="SOL" sparkline7d={null} />);
    expect(emptyHtml).toContain("Chart data unavailable");
    expect(emptyHtml).not.toContain("<svg");
  });
});

describe("CompareChart", () => {
  it("rebases series to 100 at start and renders legend, palette strokes, and 100 baseline", () => {
    const inputs = [
      { symbol: "SOL", sparkline7d: [100, 110, 120] },
      { symbol: "JUP", sparkline7d: [2, 1.9, 1.8] },
      { symbol: "BONK", sparkline7d: [0.00001, 0.000012, 0.000015] },
      { symbol: "WIF", sparkline7d: [4, 4, 4] },
    ];
    const geom = normalizeCompareSeries(inputs);
    expect(geom).not.toBeNull();
    expect(geom?.series).toHaveLength(4);
    expect(geom?.series[0]?.rebased[0]).toBeCloseTo(100, 6);
    expect(geom?.series[0]?.rebased[1]).toBeCloseTo(110, 6);
    expect(geom?.series[0]?.rebased[2]).toBeCloseTo(120, 6);
    expect(geom?.series[1]?.rebased[2]).toBeCloseTo(90, 6);
    expect(geom?.series[0]?.color).toBe("var(--chart-s1)");
    expect(geom?.series[3]?.color).toBe("var(--chart-s4)");

    const html = markup(<CompareChart series={inputs} />);
    expect(html).toContain("SOL");
    expect(html).toContain("+20.00%");
    expect(html).toContain("JUP");
    expect(html).toContain("-10.00%");
    expect(html).toContain('stroke="var(--chart-s1)"');
    expect(html).toContain('stroke="var(--chart-s2)"');
    expect(html).toContain('stroke="var(--chart-s3)"');
    expect(html).toContain('stroke="var(--chart-s4)"');
    expect(html).toContain('stroke="var(--chart-axis)"');
    expect(html).toContain('stroke-dasharray="4 4"');
    expect(html).toContain("100 (0%)");

    const emptyHtml = markup(<CompareChart series={[{ symbol: "SOL", sparkline7d: null }]} />);
    expect(emptyHtml).toContain("Comparison data unavailable");
  });
});

describe("zero inline styles", () => {
  it("neither rendered markup nor visuals source files contain inline styles", () => {
    const rendered = [
      markup(<DotSpark values={[1, 2, 3]} change={1} />),
      markup(<DotSpark values={null} change={null} />),
      markup(<DotMeter count={4} marks={["up", "down", "flat", "up"]} label="breadth" />),
      markup(<ChangeBadge value={2.5} variant="pill" />),
      markup(<ChangeBadge value={-1.2} variant="arrow" />),
      markup(<PriceChart symbol="SOL" sparkline7d={sampleSeries(10, 1, 30)} />),
      markup(
        <CompareChart
          series={[
            { symbol: "SOL", sparkline7d: [10, 11, 12] },
            { symbol: "JUP", sparkline7d: [2, 2.2, 2.1] },
          ]}
        />,
      ),
    ];

    for (const html of rendered) {
      expect(INLINE_ATTR_RE.test(html)).toBe(false);
    }

    const dir = import.meta.dirname;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".tsx") && !name.endsWith(".ts")) continue;
      if (name.endsWith(".test.tsx")) continue;
      const source = readFileSync(join(dir, name), "utf8");
      expect(INLINE_ATTR_RE.test(source), name).toBe(false);
    }
  });
});
