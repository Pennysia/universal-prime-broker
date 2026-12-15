import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { projectSmartMoneyLine } from "./ChartSmartMoneyLine";
import { buildCandleGeometry } from "./chart-geometry";
import { VOLUME_LIFT } from "./chart-overlays";
import { MultiRangeChart } from "./MultiRangeChart";
import type { CandlePoint, TokenChartResponse } from "./types";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL_ADDR = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const NOW_MS = Date.UTC(2026, 11, 11, 16, 0, 0) as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const CANDLES: readonly CandlePoint[] = [
  { t: NOW_MS - 3_600_000 * 3, o: 140, h: 144, l: 139, c: 142, v: 500_000 },
  { t: NOW_MS - 3_600_000 * 2, o: 142, h: 147, l: 141, c: 146, v: 750_000 },
  { t: NOW_MS - 3_600_000, o: 146, h: 151, l: 145, c: 149.5, v: 920_000 },
  { t: NOW_MS, o: 149.5, h: 155, l: 148, c: 154, v: 1_100_000 },
];

const SAMPLE_CHART: TokenChartResponse = {
  mint: SOL_MINT,
  range: "1D",
  poolAddress: POOL_ADDR,
  candles: CANDLES,
  priceSeries: CANDLES.map((c) => ({ t: c.t, p: c.c })),
  source: "coingecko",
  observedAt: NOW_MS,
  reason: null,
};

describe("ChartSmartMoneyLine and MultiRangeChart Smart-Money overlay", () => {
  it("projects in-range reference line + profit band, and clamps out-of-range markers cleanly", () => {
    const geom = buildCandleGeometry(CANDLES, false, VOLUME_LIFT);

    const inRange = projectSmartMoneyLine(145, 154, geom);
    expect(inRange?.placement).toBe("in_range");
    expect(inRange?.bandTop).not.toBeNull();
    expect(inRange?.bandHeight).toBeGreaterThan(0);
    expect(inRange?.label).toBe("Smart money avg $145.00 (+6.2%)");

    const above = projectSmartMoneyLine(220, 154, geom);
    expect(above?.placement).toBe("above");
    expect(above?.bandTop).toBeNull();
    expect(above?.label).toContain("▲ Smart money avg $220.00 (−30.0%)");

    const below = projectSmartMoneyLine(60, 154, geom);
    expect(below?.placement).toBe("below");
    expect(below?.label).toContain("▼ Smart money avg $60.00 (+156.7%)");

    expect(projectSmartMoneyLine(null, 154, geom)).toBeNull();
    expect(projectSmartMoneyLine(0, 154, geom)).toBeNull();
  });

  it("renders enabled Smart money overlay with dashed SVG reference line when avg entry is non-null", () => {
    const html = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={154}
        initialData={SAMPLE_CHART}
        initialSmartMoneyEntryUsd={145}
        defaultSmartMoneyOn={true}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain(">Smart money<");
    expect(html).toContain("Smart money avg $145.00 (+6.2%)");
    expect(html).toContain('stroke-dasharray="5 4"');
  });

  it("disables Smart money toggle with tooltip and omits reference line when avg entry is null", () => {
    const html = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={154}
        initialData={SAMPLE_CHART}
        initialSmartMoneyEntryUsd={null}
        defaultSmartMoneyOn={true}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain(">Smart money<");
    expect(html).toContain("disabled");
    expect(html).toContain("requires &gt;= 3 tracked traders");
    expect(html).not.toContain("Smart money avg");
  });
});
