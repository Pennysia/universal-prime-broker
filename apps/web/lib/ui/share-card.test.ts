import { describe, expect, it } from "vitest";
import type { PerpsAccountPositionWire } from "../../components/account/perps-account-api";
import { buildPerpPnlCardSpec, computePerpRoePct } from "./share-card";

describe("share-card spec builders", () => {
  it("computes exact bigint ROE % and builds Perp PnL card specs", () => {
    expect(computePerpRoePct("25.5", "100")).toBe("+25.50% ROE");
    expect(computePerpRoePct("-12.34", "200")).toBe("-6.17% ROE");
    expect(computePerpRoePct("10", "0")).toBeNull();
    expect(computePerpRoePct(null, "100")).toBeNull();

    const pos: PerpsAccountPositionWire = {
      venue: "pacifica",
      symbol: "SOL",
      side: "long",
      sizeBase: "10",
      entryPriceUsd: "55.00",
      markPriceUsd: "60.50",
      collateralUsd: "100.00",
      unrealizedPnlUsd: "55.00",
      fundingUsd: "-0.25",
      liquidationPriceUsd: "46.00",
      isolated: true,
    };
    const spec = buildPerpPnlCardSpec(pos);
    expect(spec.badge).toBe("LONG · PACIFICA");
    expect(spec.title).toBe("SOL-PERP");
    expect(spec.tone).toBe("positive");
    expect(spec.heroLabel).toBe("+55.00% ROE");
    expect(spec.heroValue).toBe("+$55.00");
    expect(spec.stats).toHaveLength(4);
    expect(spec.footerRight).toBe("upb.pennysia.com/t/SOL");
  });
});
