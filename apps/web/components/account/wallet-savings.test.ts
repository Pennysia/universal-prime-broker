import { describe, expect, it } from "vitest";
import type { PortfolioOrderWire } from "./account-api";
import { computeWalletExecutionScorecard } from "./wallet-savings";

function makeOrder(
  id: string,
  state: PortfolioOrderWire["state"],
  expected: string,
  landed: string | null,
  provider: PortfolioOrderWire["provider"] = "jupiter",
): PortfolioOrderWire {
  return {
    orderId: id,
    state,
    taker: "11111111111111111111111111111112",
    provider,
    terms: {
      sell: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", raw: "100000000" },
      expectedOut: { mint: "So11111111111111111111111111111111111111112", raw: expected },
      minOut: { mint: "So11111111111111111111111111111111111111112", raw: expected },
    },
    signature: state === "landed" ? "5Sig" : null,
    createdAt: 1_700_000_000_000,
    settledAt: state === "landed" ? 1_700_000_005_000 : null,
    receipt: landed === null ? null : { orderId: id, row: { landedNet: landed } },
  };
}

describe("wallet-savings scorecard", () => {
  it("returns explicit nulls when 0 landed fills exist", () => {
    expect(computeWalletExecutionScorecard([makeOrder("o1", "failed", "1000", null)])).toEqual({
      landedCount: 0,
      beatQuoteCount: 0,
      positiveSlippageCount: 0,
      beatQuotePctText: null,
      medianVsQuoteBps: null,
      topProvider: null,
    });
  });

  it("computes exact bigint landed-vs-quoted bps, beat-quote rate, and top provider", () => {
    const stats = computeWalletExecutionScorecard([
      makeOrder("o1", "landed", "10000", "10025", "jupiter"), // +25 bps
      makeOrder("o2", "landed", "10000", "10000", "jupiter"), // 0 bps
      makeOrder("o3", "landed", "10000", "9990", "raydium"), // -10 bps
    ]);
    expect(stats).toEqual({
      landedCount: 3,
      beatQuoteCount: 2,
      positiveSlippageCount: 1,
      beatQuotePctText: "66.6%",
      medianVsQuoteBps: 0n,
      topProvider: "jupiter",
    });
  });
});
