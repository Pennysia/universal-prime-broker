import { describe, expect, it } from "vitest";
import { estimateArbCaptureUsd, findArbOpportunity } from "./arb-ticket-math";

describe("Cross-Venue Basis / Arb Ticket math", () => {
  it("detects highest net-of-fee crossed pair and separates headline vs executable Solana pair", () => {
    const asks = [
      { price: 100.0, size: 10, total: 10, venue: "bullet" }, // 0 bps fee (quote-only)
      { price: 100.05, size: 12, total: 22, venue: "pacifica" }, // 4 bps fee (executable)
      { price: 100.3, size: 15, total: 37, venue: "bulk" },
    ];
    const bids = [
      { price: 100.25, size: 14, total: 14, venue: "bulk" }, // 3.5 bps fee (executable)
      { price: 100.2, size: 10, total: 24, venue: "imperial" },
    ];

    const opp = findArbOpportunity(asks, bids);
    expect(opp.headline).not.toBeNull();
    expect(opp.headline?.longVenue).toBe("bullet");
    expect(opp.headline?.shortVenue).toBe("bulk");
    expect(opp.headline?.executable).toBe(false);
    expect(opp.headline?.netBps).toBeGreaterThan(20);

    expect(opp.executablePair).not.toBeNull();
    expect(opp.executablePair?.longVenue).toBe("pacifica");
    expect(opp.executablePair?.shortVenue).toBe("bulk");
    expect(opp.executablePair?.executable).toBe(true);
    expect(opp.executablePair?.netBps).toBeGreaterThan(10);
  });

  it("never pairs the same venue against itself and returns null on uncrossed books", () => {
    const uncrossed = findArbOpportunity(
      [{ price: 101, size: 5, total: 5, venue: "pacifica" }],
      [{ price: 100, size: 5, total: 5, venue: "bulk" }],
    );
    expect(uncrossed.headline).toBeNull();
    expect(uncrossed.executablePair).toBeNull();

    const sameVenue = findArbOpportunity(
      [{ price: 99, size: 5, total: 5, venue: "pacifica" }],
      [{ price: 101, size: 5, total: 5, venue: "pacifica" }],
    );
    expect(sameVenue.headline).toBeNull();
  });

  it("computes exact bigint net capture USD for equal notional across legs", () => {
    const est = estimateArbCaptureUsd({
      collateralPerLegUsd: "200",
      leverage: 5,
      netBps: 15,
    });
    expect(est).toEqual({
      notionalPerLegUsd: "$1,000.00",
      estNetUsd: "+$1.50",
    });
    expect(estimateArbCaptureUsd({ collateralPerLegUsd: "0", leverage: 5, netBps: 10 })).toBeNull();
  });
});
