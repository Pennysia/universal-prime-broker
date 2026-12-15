import type { AdminCoinGeckoKeyInfo } from "@upb/core/contract/admin";
import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { CoinGeckoCreditGauge, computeCreditBurn } from "./CoinGeckoCreditGauge";

const ANALYST_KEY: AdminCoinGeckoKeyInfo = {
  plan: "Analyst",
  rateLimitPerMin: 500,
  monthlyCallCredit: 500_000,
  currentTotalMonthlyCalls: 125_000,
  currentRemainingMonthlyCalls: 375_000,
  observedAt: 1_797_000_000_000 as UnixMs,
};

describe("CoinGeckoCreditGauge", () => {
  it("computes burn percentages and warning/critical tones cleanly", () => {
    expect(computeCreditBurn(ANALYST_KEY)).toMatchObject({
      available: true,
      used: 125_000,
      remaining: 375_000,
      credit: 500_000,
      consumedPct: 25,
      barWidth: 25,
      tone: "up",
    });
    expect(
      computeCreditBurn({
        ...ANALYST_KEY,
        currentTotalMonthlyCalls: 400_000,
        currentRemainingMonthlyCalls: 100_000,
      }).tone,
    ).toBe("warn");
    expect(
      computeCreditBurn({
        ...ANALYST_KEY,
        currentTotalMonthlyCalls: 475_000,
        currentRemainingMonthlyCalls: 25_000,
      }).tone,
    ).toBe("down");
  });

  it("fails closed on null or missing monthly credit without synthesizing 0%", () => {
    expect(computeCreditBurn(null)).toMatchObject({ available: false, consumedPct: null });
    expect(computeCreditBurn({ ...ANALYST_KEY, monthlyCallCredit: 0 })).toMatchObject({
      available: false,
      consumedPct: null,
    });

    const html = markup(<CoinGeckoCreditGauge keyInfo={null} tier="demo" />);
    expect(html).toContain("CoinGecko Monthly Credit Burn");
    expect(html).toContain("unavailable on the <strong>demo</strong> tier");
    expect(html).toContain("—");
    expect(html).not.toContain("0.0%");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders SVG progress bar, remaining credits, % consumed, and rate-limit tier without inline styles", () => {
    const html = markup(<CoinGeckoCreditGauge keyInfo={ANALYST_KEY} tier="analyst" />);
    expect(html).toContain("<svg");
    expect(html).toContain('width="25"');
    expect(html).toContain("25.0%");
    expect(html).toContain("375,000");
    expect(html).toContain("125,000 / 500,000");
    expect(html).toContain("500 req/min");
    expect(html).toContain("Analyst");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
