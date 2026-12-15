import { MAX_AGE_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { DerivativesMacroStrip, type DerivativesMacroWire } from "./DerivativesMacroStrip";
import { PerpsMarketTable } from "./PerpsMarketTable";
import { PerpsScreen } from "./PerpsScreen";
import { computeClientCexEdge, indexCexBenchmarks } from "./perps-cex-edge";
import type { PerpsMarket, PerpsMarketsResponse } from "./types";

const NOW = 1_760_000_000_000;
const NOOP = () => undefined;

const SAMPLE_SOL_MARKET: PerpsMarket = {
  symbol: "SOL",
  venue: "pacifica",
  markPriceUsd: "200.20",
  indexPriceUsd: "200.00",
  fundingRateHourlyBps: 0.075, // 1.8 bps/24h
  openInterestUsd: "25000000",
  maxLeverage: 20,
  minNotionalUsd: "10",
  takerFeeBps: 4,
  maintenanceMarginBps: 250,
  observedAt: NOW,
  source: { venue: "pacifica", endpoint: "pacifica/markets" },
};

const SAMPLE_UNMATCHED_MARKET: PerpsMarket = {
  ...SAMPLE_SOL_MARKET,
  symbol: "EXOTICXYZ",
  venue: "jupiter_perps",
};

function makeFortyDerivatives(observedAt = NOW): DerivativesMacroWire {
  const tickers = Array.from({ length: 39 }, (_, i) => ({
    market: "Bybit (Futures)",
    symbol: `COIN${i}USDT`,
    indexId: `COIN${i}`,
    priceUsd: 10 + i,
    priceChange24hPct: 1.2,
    fundingRatePct: 0.01,
    openInterestUsd: 100_000_000 - i * 1_000_000,
    volume24hUsd: 250_000_000 - i * 2_000_000,
    basisPct: 0.03,
    spreadPct: 0.02,
  }));
  // Place SOL at the 40th slot to prove zero 6-row slicing!
  tickers.push({
    market: "Binance (Futures)",
    symbol: "SOLUSDT",
    indexId: "SOL",
    priceUsd: 200,
    priceChange24hPct: 2.1,
    fundingRatePct: 0.02, // 6.0 bps/24h -> +4.2 bps/24h cheaper on Pacifica!
    openInterestUsd: 620_000_000,
    volume24hUsd: 3_100_000_000,
    basisPct: 0.04,
    spreadPct: 0.01,
  });

  return {
    observedAt,
    exchanges: [
      {
        id: "binance_futures",
        name: "Binance (Futures)",
        openInterestBtc: 210_000,
        tradeVolume24hBtc: 940_000,
        perpetualsCount: 380,
        futuresCount: 12,
        yearEstablished: 2019,
        image: null,
      },
    ],
    tickers,
  };
}

describe("perps CEX funding edge & basis matrix", () => {
  it("exposes all 40 CoinGecko derivative contracts in DerivativesMacroStrip with funding edge and Preview Trade", () => {
    const wire = makeFortyDerivatives(NOW);
    const html = markup(
      <DerivativesMacroStrip
        initialData={wire}
        marketsBySymbol={{ SOL: [SAMPLE_SOL_MARKET] }}
        onPreview={NOOP}
        nowMs={NOW}
      />,
    );

    expect(html).toContain("40 CEX contracts");
    expect(html).toContain("All 40 global perpetual contracts by OI");
    // Both first and 40th contract are rendered (never sliced to 6)
    expect(html).toContain("COIN0USDT");
    expect(html).toContain("COIN38USDT");
    expect(html).toContain("SOLUSDT");
    expect(html).toContain("Binance (Futures)");
    expect(html).toContain("+4.2 bps/24h cheaper than Binance");
    expect(html).toContain("Preview Trade");
    expect(html).toContain("Data provided by CoinGecko");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders vs CEX Funding Edge column, breakdown popover, and Preview Trade in PerpsMarketTable", () => {
    const wire = makeFortyDerivatives(NOW);
    const cexMap = indexCexBenchmarks(wire.tickers, wire.observedAt, NOW);

    const matchedHtml = markup(
      <PerpsMarketTable
        symbol="SOL"
        rows={[SAMPLE_SOL_MARKET]}
        onPreview={NOOP}
        cexMap={cexMap}
        nowMs={NOW}
      />,
    );
    expect(matchedHtml).toContain("vs CEX Funding Edge");
    expect(matchedHtml).toContain("+4.2 bps/24h cheaper than Binance");
    expect(matchedHtml).toContain("SOLUSDT · Binance (Futures)");
    expect(matchedHtml).toContain("+1.8 bps/24h");
    expect(matchedHtml).toContain("+6.0 bps/24h");
    expect(matchedHtml).toContain("+10.0 bps");
    expect(matchedHtml).toContain("Preview Trade");
    expect(matchedHtml).not.toMatch(/ style\s*=/);

    // Unmatched symbol fails closed to dash
    const unmatchedHtml = markup(
      <PerpsMarketTable
        symbol="EXOTICXYZ"
        rows={[SAMPLE_UNMATCHED_MARKET]}
        onPreview={NOOP}
        cexMap={cexMap}
        nowMs={NOW}
      />,
    );
    expect(unmatchedHtml).not.toContain("cheaper than");
    expect(unmatchedHtml).not.toContain("pricier than");
  });

  it("fails closed when CEX derivatives snapshot is stale beyond MAX_AGE_MS.shopGate", () => {
    const staleWire = makeFortyDerivatives(NOW - MAX_AGE_MS.shopGate - 1);
    const staleMap = indexCexBenchmarks(staleWire.tickers, staleWire.observedAt, NOW);
    expect(staleMap.size).toBe(0);
    expect(computeClientCexEdge(SAMPLE_SOL_MARKET, staleMap, NOW)).toBeNull();
  });

  it("wires all 40 CEX derivatives into PerpsScreen without inline styles", () => {
    const markets: PerpsMarketsResponse = {
      observedAt: NOW,
      venues: [{ venue: "pacifica", ok: true, count: 1 }],
      marketsBySymbol: { SOL: [SAMPLE_SOL_MARKET] },
    };
    const html = markup(
      <PerpsScreen
        initialMarkets={markets}
        initialDerivatives={makeFortyDerivatives(NOW)}
        nowMs={NOW}
      />,
    );
    expect(html).toContain("40 CEX contracts");
    expect(html).toContain("+4.2 bps/24h cheaper than Binance");
    expect(html).toContain("Preview Trade");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
