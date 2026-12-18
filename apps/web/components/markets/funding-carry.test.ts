import { describe, expect, it } from "vitest";
import { computeFundingCarryOpportunities, formatBreakEven } from "./funding-carry";
import type { PerpsMarket } from "./types";

function mk(
  venue: PerpsMarket["venue"],
  fundingRateHourlyBps: number | null,
  takerFeeBps = 3.5,
): PerpsMarket {
  return {
    symbol: "SOL",
    venue,
    markPriceUsd: "100",
    indexPriceUsd: "100",
    fundingRateHourlyBps,
    openInterestUsd: "1000000",
    maxLeverage: 20,
    minNotionalUsd: "10",
    takerFeeBps,
    maintenanceMarginBps: 250,
    observedAt: 1_700_000_000_000,
    source: { venue, endpoint: "test" },
  };
}

describe("cross-venue funding carry scanner", () => {
  it("pairs lowest long funding with highest short funding, computes APR & break-even, and skips null funding", () => {
    const ops = computeFundingCarryOpportunities({
      SOL: [
        mk("pacifica", -0.2, 4), // -17.52% APR
        mk("bulk", 0.5, 3.5), // +43.80% APR -> spread 0.7 bps/hr = +61.32% APR
        mk("jupiter_perps", 1.2, 6), // 1-sided borrow fee must ALWAYS be excluded from 2-sided carry!
      ],
      BTC: [
        mk("pacifica", 0.1, 4),
        mk("phoenix", 0.1, 2), // 0 spread -> excluded
      ],
    });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      symbol: "SOL",
      longVenue: "pacifica",
      shortVenue: "bulk",
      longFundingAprPct: -17.52,
      shortFundingAprPct: 43.8,
      netCarryAprPct: 61.32,
      roundTripFeeBps: 15,
      bothExecutable: true,
    });
    expect(ops[0]?.breakEvenHours).toBe(21.4);
    expect(formatBreakEven(21.4)).toBe("21.4h");
    expect(formatBreakEven(72)).toBe("3.0d");
  });
});
