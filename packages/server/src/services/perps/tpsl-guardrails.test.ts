import { describe, expect, it } from "vitest";
import { validateLimitAndTpsl } from "./tpsl-guardrails";

describe("validateLimitAndTpsl", () => {
  const baseLong = {
    side: "long" as const,
    orderType: "market" as const,
    markPriceUsd: "100",
    entryPriceUsd: "100",
    estLiquidationPriceUsd: "82",
    sizeUsd: "1000",
  };

  it("computes exact bigint TP gain, SL loss, and R:R for a valid long", () => {
    const res = validateLimitAndTpsl({
      ...baseLong,
      takeProfitPriceUsd: "120",
      stopLossPriceUsd: "90",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.estTakeProfitUsd).toBe("200");
    expect(res.estStopLossUsd).toBe("-100");
    expect(res.riskRewardRatio).toBe("2");
  });

  it("uses limitPriceUsd as the effective entry reference when orderType is limit", () => {
    const res = validateLimitAndTpsl({
      ...baseLong,
      orderType: "limit",
      limitPriceUsd: "95",
      takeProfitPriceUsd: "114",
      stopLossPriceUsd: "90",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.effectiveEntryPriceUsd).toBe("95");
    expect(res.limitPriceUsd).toBe("95");
    expect(res.estTakeProfitUsd).toBe("200");
  });

  it("rejects inverted TP/SL and stop-loss worse than liquidation (long & short)", () => {
    const badTp = validateLimitAndTpsl({ ...baseLong, takeProfitPriceUsd: "98" });
    expect(badTp.ok).toBe(false);
    if (!badTp.ok) expect(badTp.code).toBe("invalid_take_profit");

    const slBelowLiq = validateLimitAndTpsl({ ...baseLong, stopLossPriceUsd: "80" });
    expect(slBelowLiq.ok).toBe(false);
    if (!slBelowLiq.ok) expect(slBelowLiq.code).toBe("invalid_stop_loss");

    const shortOk = validateLimitAndTpsl({
      side: "short",
      orderType: "limit",
      markPriceUsd: "100",
      entryPriceUsd: "100",
      estLiquidationPriceUsd: "118",
      sizeUsd: "1000",
      limitPriceUsd: "102",
      takeProfitPriceUsd: "92",
      stopLossPriceUsd: "110",
    });
    expect(shortOk.ok).toBe(true);

    const shortSlAboveLiq = validateLimitAndTpsl({
      side: "short",
      orderType: "market",
      markPriceUsd: "100",
      entryPriceUsd: "100",
      estLiquidationPriceUsd: "118",
      sizeUsd: "1000",
      stopLossPriceUsd: "120",
    });
    expect(shortSlAboveLiq.ok).toBe(false);
  });

  it("rejects missing or fat-finger limit prices outside 0.2x-5x mark", () => {
    const missing = validateLimitAndTpsl({ ...baseLong, orderType: "limit" });
    expect(missing.ok).toBe(false);
    const fatFinger = validateLimitAndTpsl({
      ...baseLong,
      orderType: "limit",
      limitPriceUsd: "999",
    });
    expect(fatFinger.ok).toBe(false);
  });
});
