import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { PerpOrderControls } from "./PerpOrderControls";
import { computeClientTpsl, nudgePriceByBps, venueSupportsOrderMode } from "./perp-tpsl-math";

describe("Perps Limit + TP/SL client math & UI", () => {
  it("computes live PnL and R:R in pure bigint and guards against bad SL/TP", () => {
    const ok = computeClientTpsl({
      side: "buy",
      orderType: "limit",
      entryPriceUsd: "100",
      estLiquidationPriceUsd: "80",
      sizeUsd: "1000",
      limitPriceUsd: "100",
      takeProfitPriceUsd: "115",
      stopLossPriceUsd: "95",
    });
    expect(ok.error).toBeNull();
    expect(ok.estTpUsd).toBe("+$150.00");
    expect(ok.estSlUsd).toBe("-$50.00");
    expect(ok.riskReward).toBe("3R");

    const bad = computeClientTpsl({
      side: "buy",
      orderType: "market",
      entryPriceUsd: "100",
      estLiquidationPriceUsd: "85",
      sizeUsd: "1000",
      limitPriceUsd: "",
      takeProfitPriceUsd: "",
      stopLossPriceUsd: "80",
    });
    expect(bad.error).toContain("liquidation");
    expect(nudgePriceByBps("100", 500n)).toBe("105");
    expect(nudgePriceByBps("100", -50n)).toBe("99.5");
  });

  it("enforces honest venue capability gating for Limit and TP/SL", () => {
    expect(venueSupportsOrderMode("pacifica", "limit", true)).toBe(true);
    expect(venueSupportsOrderMode("gmtrade", "limit", true)).toBe(true);
    expect(venueSupportsOrderMode("bulk", "limit", false)).toBe(true);
    expect(venueSupportsOrderMode("bulk", "limit", true)).toBe(false);
    expect(venueSupportsOrderMode("jupiter_perps", "limit", false)).toBe(false);
    expect(venueSupportsOrderMode("jupiter_perps", "market", false)).toBe(true);
  });

  it("renders Market/Limit toggle, TIF chips, and TP/SL stats cleanly with zero inline styles", () => {
    const summary = computeClientTpsl({
      side: "buy",
      orderType: "limit",
      entryPriceUsd: "100",
      estLiquidationPriceUsd: "80",
      sizeUsd: "1000",
      limitPriceUsd: "99.5",
      takeProfitPriceUsd: "110",
      stopLossPriceUsd: "94",
    });
    const html = markup(
      <PerpOrderControls
        side="buy"
        busy={false}
        refPriceUsd="100"
        orderType="limit"
        limitPriceUsd="99.5"
        tif="GTC"
        takeProfitPriceUsd="110"
        stopLossPriceUsd="94"
        tpslSummary={summary}
        onOrderTypeChange={() => {}}
        onLimitPriceChange={() => {}}
        onTifChange={() => {}}
        onTakeProfitChange={() => {}}
        onStopLossChange={() => {}}
      />,
    );
    expect(html).toContain("Limit price (USD)");
    expect(html).toContain("Post-Only");
    expect(html).toContain("Take Profit");
    expect(html).toContain("Stop Loss");
    expect(html).toContain("R:R");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
