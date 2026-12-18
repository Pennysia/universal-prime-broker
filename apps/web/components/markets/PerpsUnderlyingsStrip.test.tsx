import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { PerpsScreen } from "./PerpsScreen";
import { PerpsUnderlyingsStrip, type PerpsUnderlyingsWire } from "./PerpsUnderlyingsStrip";

const NOW = 1_797_100_000_000;

const SAMPLE_UNDERLYINGS: PerpsUnderlyingsWire = {
  underlyings: [
    {
      symbol: "SOL",
      name: "Solana",
      coinId: "solana",
      globalIndexPriceUsd: 184.4,
      globalOpenInterestUsd: 3_400_000_000,
      globalVolume24hUsd: 11_200_000_000,
      globalAvgFundingRatePct: 0.015,
      globalFundingRate24hBps: 4.5,
      globalBasisPct: 0.04,
      globalContractsCount: 42,
      pennysiaVenueCount: 5,
      pennysiaVenues: ["hyperliquid", "jupiter_perps", "lighter", "pacifica", "phoenix"],
      pennysiaTotalOpenInterestUsd: 340_000_000,
      pennysiaAvgFundingRateHourlyBps: 0.1,
      pennysiaAvgFundingRate24hBps: 2.4,
      pennysiaOiSharePct: 10,
      fundingEdge24hBps: 2.1,
      maxLeverage: 100,
    },
    {
      symbol: "BTC",
      name: "Bitcoin",
      coinId: "bitcoin",
      globalIndexPriceUsd: 98_500,
      globalOpenInterestUsd: 28_000_000_000,
      globalVolume24hUsd: 54_000_000_000,
      globalAvgFundingRatePct: 0.01,
      globalFundingRate24hBps: 3.0,
      globalBasisPct: 0.05,
      globalContractsCount: 95,
      pennysiaVenueCount: 6,
      pennysiaVenues: ["aster", "backpack", "hyperliquid", "lighter", "orderly", "pacifica"],
      pennysiaTotalOpenInterestUsd: 1_400_000_000,
      pennysiaAvgFundingRateHourlyBps: 0.15,
      pennysiaAvgFundingRate24hBps: 3.6,
      pennysiaOiSharePct: 5,
      fundingEdge24hBps: -0.6,
      maxLeverage: 50,
    },
    {
      symbol: "ETH",
      name: "Ethereum",
      coinId: "ethereum",
      globalIndexPriceUsd: 3_650,
      globalOpenInterestUsd: 14_000_000_000,
      globalVolume24hUsd: 25_000_000_000,
      globalAvgFundingRatePct: 0.008,
      globalFundingRate24hBps: 2.4,
      globalBasisPct: 0.03,
      globalContractsCount: 80,
      pennysiaVenueCount: 4,
      pennysiaVenues: ["hyperliquid", "jupiter_perps", "lighter", "pacifica"],
      pennysiaTotalOpenInterestUsd: null,
      pennysiaAvgFundingRateHourlyBps: null,
      pennysiaAvgFundingRate24hBps: null,
      pennysiaOiSharePct: null,
      fundingEdge24hBps: null,
      maxLeverage: 50,
    },
    {
      symbol: "JUP",
      name: "Jupiter",
      coinId: "jupiter-exchange-solana",
      globalIndexPriceUsd: 1.12,
      globalOpenInterestUsd: 150_000_000,
      globalVolume24hUsd: 420_000_000,
      globalAvgFundingRatePct: 0.006,
      globalFundingRate24hBps: 1.8,
      globalBasisPct: -0.02,
      globalContractsCount: 18,
      pennysiaVenueCount: 2,
      pennysiaVenues: ["hyperliquid", "pacifica"],
      pennysiaTotalOpenInterestUsd: 15_000_000,
      pennysiaAvgFundingRateHourlyBps: 0.05,
      pennysiaAvgFundingRate24hBps: 1.2,
      pennysiaOiSharePct: 10,
      fundingEdge24hBps: 0.6,
      maxLeverage: 20,
    },
  ],
  benchmarks: [],
  pennysiaVenueCount: 8,
  source: "coingecko",
  observedAt: NOW,
  reason: null,
  tierRequired: null,
};

describe("PerpsUnderlyingsStrip", () => {
  it("renders SOL/BTC/ETH/JUP global vs Pennysia OI and funding comparison with zero inline styles", () => {
    const html = markup(
      <PerpsUnderlyingsStrip initialData={SAMPLE_UNDERLYINGS} onPreview={() => undefined} />,
    );
    expect(html).toContain("Global Underlyings Benchmark (SOL · BTC · ETH · JUP)");
    expect(html).toContain("Pennysia 8/8 Solana venues vs global CEX+DEX");
    expect(html).toContain("$3.40B");
    expect(html).toContain("$340M");
    expect(html).toContain("+2.1 bps/24h cheaper");
    expect(html).toContain("10.00% share");
    expect(html).toContain("BTC");
    expect(html).toContain("ETH");
    expect(html).toContain("JUP");
    expect(html).toContain("Data provided by CoinGecko");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders clean Analyst-tier fallback and mounts inside PerpsScreen", () => {
    const gated: PerpsUnderlyingsWire = {
      underlyings: [],
      benchmarks: [],
      pennysiaVenueCount: 0,
      source: null,
      observedAt: null,
      reason: "plan_error",
      tierRequired: "analyst",
    };
    const gatedHtml = markup(<PerpsUnderlyingsStrip initialData={gated} />);
    expect(gatedHtml).toContain("CoinGecko Analyst+ API plan");
    expect(gatedHtml).not.toMatch(/ style\s*=/);

    const screenHtml = markup(
      <PerpsScreen
        initialMarkets={{ marketsBySymbol: {}, venues: [], observedAt: NOW }}
        initialDerivatives={{ exchanges: [], tickers: [], observedAt: NOW }}
        initialUnderlyings={SAMPLE_UNDERLYINGS}
        nowMs={NOW}
      />,
    );
    expect(screenHtml).toContain("Global Underlyings Benchmark (SOL · BTC · ETH · JUP)");
    expect(screenHtml).not.toMatch(/ style\s*=/);
  });
});
