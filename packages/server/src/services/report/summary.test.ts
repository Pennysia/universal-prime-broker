import { encode } from "@upb/core/contract/codec";
import { ReportSummarySchema } from "@upb/core/contract/report";
import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { rowFor, UNSUPPORTED } from "./rows";
import { reportSummary } from "./summary";
import { SOL, USDC } from "./testing";
import { AT, E18, pairReference, screenedSwap } from "./testing-rows";

const window = { from: unixMs(AT - 2 * 86_400_000), to: AT };
const discovery = {
  scanned: 40,
  skipped: { failed_tx: 3, not_signer: 20 },
  swaps: [],
  overLimit: 7,
};
const base = { discovery, plan: "keyless" as const, window, limits: { maxSwaps: 10, days: 2 } };

describe("reportSummary", () => {
  it("has null totals, never zero, when nothing is priced", () => {
    const rows = [
      rowFor(screenedSwap(1, SOL, 1_000_000_000n, USDC, 150_000_000n), UNSUPPORTED, []),
      rowFor(
        screenedSwap(2, USDC, 150_000_000n, SOL, 1_000_000_000n),
        { reference: null, unpricedReason: "no_pool" },
        [],
      ),
    ];
    const summary = reportSummary({ ...base, rows });
    expect(summary).toMatchObject({
      priced: 0,
      unpriced: { unsupported_token: 1, no_pool: 1 },
      cost: null,
      improvement: null,
      net: null,
      noise: null,
      bandWorstCase: null,
      fees: null,
      medianCentiBps: null,
      notionalWeightedCentiBps: null,
      worst: null,
      methods: {},
    });
    expect(() => encode(ReportSummarySchema, summary)).not.toThrow();
  });

  it("is null-totalled with no rows at all, and still says what was scanned", () => {
    const summary = reportSummary({ ...base, rows: [] });
    expect(summary).toMatchObject({
      scanned: { signatures: 40, swaps: 7, skipped: { failed_tx: 3, not_signer: 20 } },
      priced: 0,
      cost: null,
      net: null,
      plan: "keyless",
      window,
      limits: { maxSwaps: 10, days: 2 },
    });
  });

  it("counts methods, reasons and totals from the rows", () => {
    const priced = (n: number, out: bigint) =>
      rowFor(
        screenedSwap(n, SOL, 1_000_000_000n, USDC, out),
        { reference: pairReference(SOL, USDC, 151n * E18, E18), unpricedReason: null },
        [],
      );
    const rows = [
      priced(1, 150_000_000n),
      priced(2, 149_000_000n),
      rowFor(screenedSwap(3, SOL, 1n, USDC, 1n), UNSUPPORTED, []),
    ];
    const summary = reportSummary({ ...base, rows });
    expect(summary.priced).toBe(2);
    expect(summary.unpriced).toEqual({ unsupported_token: 1 });
    expect(summary.methods).toEqual({ pair_1m: 2 });
    // $1 and $2 of execution cost against 151 USDC per SOL.
    expect(summary.cost).toEqual({ value: 3n * E18, rows: 2 });
    expect(summary.net).toEqual({ value: 3n * E18, rows: 2 });
    expect(summary.improvement).toBeNull();
    expect(summary.worst?.lowerBoundCentiBps).toBeGreaterThan(0n);
    expect(summary.scanned.swaps).toBe(7);
    expect(() => encode(ReportSummarySchema, summary)).not.toThrow();
  });
});
