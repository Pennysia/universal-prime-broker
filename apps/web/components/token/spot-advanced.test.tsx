import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { SpotModeBar } from "./SpotModeBar";
import {
  computeLimitTakingAmount,
  formatTokenRaw,
  shouldSuggestSmartFill,
  splitSwapSlices,
} from "./spot-advanced-math";

describe("Spot Limit & Smart Fill math and UI", () => {
  it("computes exact bigint limit takingAmount on buy & sell sides", () => {
    // Buy SOL with 100 USDC (6 dec) at target price $50 -> exactly 2 SOL (9 dec)
    const buyOut = computeLimitTakingAmount({
      side: "buy",
      sellRaw: 100_000_000n,
      sellDecimals: 6,
      buyDecimals: 9,
      targetPriceUsd: "50",
      counterPriceUsd: "1",
    });
    expect(buyOut).toBe(2_000_000_000n);
    expect(formatTokenRaw(buyOut ?? 0n, 9)).toBe("2");

    // Sell 2 SOL (9 dec) for USDC (6 dec) at target price $125 -> exactly 250 USDC
    const sellOut = computeLimitTakingAmount({
      side: "sell",
      sellRaw: 2_000_000_000n,
      sellDecimals: 9,
      buyDecimals: 6,
      targetPriceUsd: "125",
      counterPriceUsd: "1",
    });
    expect(sellOut).toBe(250_000_000n);
  });

  it("splits swap amounts into exact bigint slices preserving total sum", () => {
    const slices3 = splitSwapSlices(100_000_000n, 3);
    expect(slices3).toEqual([33_333_334n, 33_333_333n, 33_333_333n]);
    expect(slices3.reduce((a, b) => a + b, 0n)).toBe(100_000_000n);

    const slices5 = splitSwapSlices(10_000_003n, 5);
    expect(slices5).toHaveLength(5);
    expect(slices5.reduce((a, b) => a + b, 0n)).toBe(10_000_003n);
  });

  it("suggests Smart Fill when providerImpactPct >= 1.5% and renders cleanly", () => {
    const highImpact = { providerImpactPct: 2.1 } as Parameters<typeof shouldSuggestSmartFill>[0];
    const lowImpact = { providerImpactPct: 0.4 } as Parameters<typeof shouldSuggestSmartFill>[0];
    expect(shouldSuggestSmartFill(highImpact)).toBe(true);
    expect(shouldSuggestSmartFill(lowImpact)).toBe(false);

    const html = markup(
      <SpotModeBar mode="swap" offer={highImpact} locked={false} onChange={() => {}} />,
    );
    expect(html).toContain("Swap");
    expect(html).toContain("Limit");
    expect(html).toContain("Smart Fill");
    expect(html).toContain("High impact");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
