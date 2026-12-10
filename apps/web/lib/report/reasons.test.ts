import { formatBps, formatUsd } from "@upb/core/format";
import {
  DUST_USD,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_REFERENCE_RESERVE_USD,
} from "@upb/core/report-math";
import { describe, expect, it } from "vitest";
import { unpricedTitle } from "./reasons";

describe("unpricedTitle, the guards of decision 0006", () => {
  it("states each threshold from core's constants, as the Assumptions card does", () => {
    expect(unpricedTitle("thin_pool")).toBe(
      "Pool reserve under $10,000.00, or too few prices for a band",
    );
    expect(unpricedTitle("volatile")).toBe("The market moved more than 10.00 % around this fill");
    expect(unpricedTitle("dust")).toBe("Worth under $1.00 at the market price");
    expect(unpricedTitle("not_comparable")).toBe(
      "More than 10 × band and 25.00 % from the market: not a plain swap",
    );
  });

  it("formats each threshold with the same formatter as the card", () => {
    const cases: [string, string][] = [
      [unpricedTitle("thin_pool"), formatUsd(MIN_REFERENCE_RESERVE_USD)],
      [unpricedTitle("volatile"), formatBps(MAX_BAND_CENTI_BPS)],
      [unpricedTitle("dust"), formatUsd(DUST_USD)],
      [unpricedTitle("not_comparable"), formatBps(IMPLAUSIBLE_FLOOR_CENTI_BPS)],
    ];
    for (const [title, threshold] of cases) expect(title).toContain(threshold);
  });
});
