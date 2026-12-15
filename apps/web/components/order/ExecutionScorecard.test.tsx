import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { FillRow } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { decodeRow } from "../../lib/report/testing";
import { markup } from "../../lib/ui/testing";
import {
  computeQuotedVsLandedBps,
  ExecutionScorecard,
  formatQuotedVsLandedBps,
  type ScorecardDeliverySummary,
} from "./ExecutionScorecard";

const BASE = decodeRow(FILL_ROW_EXAMPLE);

const DELIVERY: ScorecardDeliverySummary = {
  global: {
    fillCount: 24,
    medianLandedVsQuotedBps: 2,
    beatQuoteRateBps: 8_750,
    beatQuoteRate: 0.875,
  },
  providers: {
    jupiter: {
      fillCount: 18,
      medianLandedVsQuotedBps: 3,
      beatQuoteRateBps: 9_444,
      beatQuoteRate: 0.9444,
    },
  },
  sinceMs: null,
};

const EMPTY_DELIVERY: ScorecardDeliverySummary = {
  global: {
    fillCount: 0,
    medianLandedVsQuotedBps: null,
    beatQuoteRateBps: null,
    beatQuoteRate: null,
  },
  providers: {},
  sinceMs: null,
};

describe("ExecutionScorecard", () => {
  it("computes exact-bigint Quoted vs. Landed bps and fails closed on missing/zero quote", () => {
    expect(computeQuotedVsLandedBps(100_000n, 100_400n)).toBe(40n);
    expect(computeQuotedVsLandedBps(100_000n, 99_900n)).toBe(-10n);
    expect(computeQuotedVsLandedBps(null, 100_000n)).toBeNull();
    expect(computeQuotedVsLandedBps(0n, 100_000n)).toBeNull();
    expect(formatQuotedVsLandedBps(40n)).toBe("+40 bps");
    expect(formatQuotedVsLandedBps(-10n)).toBe("−10 bps");
    expect(formatQuotedVsLandedBps(null)).toBe("—");
  });

  it("renders all four scorecard metrics with oversized depth link and zero inline styles", () => {
    const row: FillRow = { ...BASE, poolVolumeSharePct: 14.8 };
    const html = markup(
      <ExecutionScorecard row={row} provider="jupiter" initialDelivery={DELIVERY} />,
    );
    expect(html).toContain("Execution Scorecard");
    expect(html).toContain("Quoted vs. Landed");
    expect(html).toContain("−1 bps");
    expect(html).toContain("Landed vs. Market");
    expect(html).toContain("8.7 bps");
    expect(html).toContain("1m candle");
    expect(html).toContain("Pool Volume Participation");
    expect(html).toContain("14.8%");
    expect(html).toContain("Oversized");
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain("Venue Beat-Quote Rate");
    expect(html).toContain("94.4%");
    expect(html).toContain("18 verified fills");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed to dashes and 'No fills yet' when volume share or delivery fills are absent", () => {
    const row: FillRow = { ...BASE, poolVolumeSharePct: null };
    const html = markup(
      <ExecutionScorecard row={row} provider="jupiter" initialDelivery={EMPTY_DELIVERY} />,
    );
    expect(html).toContain("No fills yet");
    expect(html).toContain('title="No pool candle volume available"');
    expect(html).not.toContain("0.0%");
    expect(html).not.toContain("0%");
    expect(html).not.toContain("Oversized");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
