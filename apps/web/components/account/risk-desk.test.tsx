import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { OpenLimitOrdersCard } from "./OpenLimitOrdersCard";
import { LiqHealthCell, PerpRowRiskControls } from "./PortfolioPerpRiskControls";
import { computeLiqDistance, scaleBaseSizeByBps } from "./perp-risk-math";
import type { PerpsAccountPositionWire } from "./perps-account-api";

const WALLET = testKeypair(92).wallet;

const SAMPLE_LONG: PerpsAccountPositionWire = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeBase: "10.0000",
  entryPriceUsd: "100",
  markPriceUsd: "100",
  collateralUsd: "200",
  unrealizedPnlUsd: "25",
  fundingUsd: "-0.40",
  liquidationPriceUsd: "84",
  isolated: false,
};

describe("Unified Risk Desk & Open Limit Orders Manager", () => {
  it("computes pure bigint liquidation distance & severity tiers (safe / warn / danger)", () => {
    const warn = computeLiqDistance(SAMPLE_LONG); // 16% away -> warn
    expect(warn?.distancePctText).toBe("16.0%");
    expect(warn?.tone).toBe("warn");

    const danger = computeLiqDistance({ ...SAMPLE_LONG, liquidationPriceUsd: "93" }); // 7% -> danger
    expect(danger?.distancePctText).toBe("7.0%");
    expect(danger?.tone).toBe("danger");

    const safeShort = computeLiqDistance({
      ...SAMPLE_LONG,
      side: "short",
      markPriceUsd: "100",
      liquidationPriceUsd: "130",
    });
    expect(safeShort?.distancePctText).toBe("30.0%");
    expect(safeShort?.tone).toBe("safe");
  });

  it("scales base size cleanly for partial closes in pure bigint", () => {
    expect(scaleBaseSizeByBps("10.0000", 2_500)).toBe("2.5");
    expect(scaleBaseSizeByBps("10.0000", 5_000)).toBe("5");
    expect(scaleBaseSizeByBps("10.0000", 7_500)).toBe("7.5");
    expect(scaleBaseSizeByBps("10.0000", 10_000)).toBe("10.0000");
  });

  it("renders SVG LiqHealthCell, Partial Close + TP/SL controls, and OpenLimitOrdersCard with zero inline styles", () => {
    const liqHtml = markup(<LiqHealthCell position={SAMPLE_LONG} />);
    expect(liqHtml).toContain("<svg");
    expect(liqHtml).toContain("16.0%");
    expect(liqHtml).not.toMatch(/ style\s*=/);

    const ctrlHtml = markup(
      <PerpRowRiskControls
        position={SAMPLE_LONG}
        canSign
        busy={false}
        onPartialClose={() => {}}
        onSaveTpsl={() => {}}
      />,
    );
    expect(ctrlHtml).toContain("25%");
    expect(ctrlHtml).toContain("50%");
    expect(ctrlHtml).toContain("75%");
    expect(ctrlHtml).toContain("TP/SL");
    expect(ctrlHtml).not.toMatch(/ style\s*=/);

    const limitHtml = markup(
      <OpenLimitOrdersCard
        wallet={WALLET}
        signer={null}
        initialOrders={[
          {
            orderKey: "OrderKey11111111111111111111111111111111111",
            inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            outputMint: "So11111111111111111111111111111111111111112",
            makingAmount: "100000000",
            takingAmount: "2000000000",
            remainingMakingAmount: "100000000",
            remainingTakingAmount: "2000000000",
            createdAt: null,
            expiredAt: null,
            status: "Open",
          },
        ]}
      />,
    );
    expect(limitHtml).toContain("Open limit orders");
    expect(limitHtml).toContain("USDC");
    expect(limitHtml).toContain("SOL");
    expect(limitHtml).toContain("Cancel");
    expect(limitHtml).not.toMatch(/ style\s*=/);
  });
});
