import type { UnixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import type { PerpsCexEdge } from "../markets/types";
import { PerpTradeBox } from "./PerpTradeBox";
import type { PerpsPreviewItem } from "./provider-groups";

const NOW = 1_760_000_000_000;

const PREVIEW: PerpsPreviewItem = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeUsd: "500.00",
  collateralUsd: "100.00",
  leverage: 5,
  entryPriceUsd: "200.20",
  estLiquidationPriceUsd: "164.00",
  estimatedFeeUsd: "0.20",
  priceImpactBps: 1,
  fundingHourlyBps: 0.075,
  carry24hUsd: "0.09",
  allInCostBps: 5.8,
  savingsBpsVsNext: 2.1,
  observedAt: NOW as UnixMs,
};

const FRESH_EDGE: PerpsCexEdge = {
  exchangeLabel: "Binance",
  cexMarket: "Binance (Futures)",
  cexSymbol: "SOLUSDT",
  cexPriceUsd: 200,
  cexFundingRate24hBps: 6.0,
  onchainFundingRate24hBps: 1.8,
  fundingEdge24hBps: 4.2,
  basisSpreadBps: 10.0,
  cexBasisPct: 0.04,
  cexSpreadPct: 0.01,
  cexOpenInterestUsd: 600_000_000,
  cexVolume24hUsd: 2_500_000_000,
  observedAt: NOW,
};

const BASE_PROPS = {
  symbol: "SOL",
  side: "buy" as const,
  leverage: 5,
  collateralUsd: "100",
  selectedVenue: "pacifica" as const,
  guardrails: {
    perpsEnabled: true,
    allowedVenues: ["pacifica"] as const,
    maxLeverage: 20,
    minLeverage: 2,
    maxNotionalUsd: 25_000,
    maxMarketAgeMs: 60_000,
  },
  loading: false,
  error: null,
  positions: [],
  connected: true,
  execState: { phase: "idle" as const },
  onCollateralChange: () => undefined,
  onSelectVenue: () => undefined,
  onConnect: () => undefined,
  onSubmitOrder: () => undefined,
  onDeposit: () => undefined,
  onClosePosition: () => undefined,
  onDismissExec: () => undefined,
};

describe("PerpTradeBox vs CEX Funding Edge pill", () => {
  it("renders concise vs CEX Funding Edge pill when a fresh CEX benchmark matches", () => {
    const html = markup(
      <PerpTradeBox {...BASE_PROPS} previews={[{ ...PREVIEW, cexEdge: FRESH_EDGE }]} nowMs={NOW} />,
    );
    expect(html).toContain("vs CEX Funding Edge");
    expect(html).toContain("+4.2 bps/24h cheaper than Binance");
    expect(html).toContain("SOLUSDT (Binance (Futures))");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("hides the pill cleanly when CEX benchmark is stale (> MAX_AGE_MS.shopGate) or unmatched", () => {
    const staleEdge: PerpsCexEdge = {
      ...FRESH_EDGE,
      observedAt: NOW - MAX_AGE_MS.shopGate - 1,
    };
    const staleHtml = markup(
      <PerpTradeBox {...BASE_PROPS} previews={[{ ...PREVIEW, cexEdge: staleEdge }]} nowMs={NOW} />,
    );
    expect(staleHtml).not.toContain("vs CEX Funding Edge");

    const unmatchedHtml = markup(
      <PerpTradeBox {...BASE_PROPS} previews={[PREVIEW]} cexEdge={null} nowMs={NOW} />,
    );
    expect(unmatchedHtml).not.toContain("vs CEX Funding Edge");
  });
});
