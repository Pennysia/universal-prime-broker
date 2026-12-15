import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import type { TreasuriesWire } from "../markets/TreasuriesPanel";
import { resolveTreasuryCoin, TokenTreasuriesCard } from "./TokenTreasuriesCard";

const SAMPLE_SOL_TREASURIES: TreasuriesWire = {
  coin: "solana",
  symbol: "SOL",
  totalHoldings: 1_500_000,
  totalValueUsd: 270_000_000,
  pctOfTotalSupply: 0.3,
  companies: {
    entityType: "companies",
    holderCount: 1,
    totalHoldings: 1_250_000,
    totalValueUsd: 225_000_000,
    pctOfTotalSupply: 0.25,
    observedAt: 1_797_100_000_000,
    reason: null,
  },
  governments: {
    entityType: "governments",
    holderCount: 1,
    totalHoldings: 250_000,
    totalValueUsd: 45_000_000,
    pctOfTotalSupply: 0.05,
    observedAt: 1_797_100_000_000,
    reason: null,
  },
  ledger: [
    {
      entityType: "companies",
      name: "Solana Treasury Corp",
      symbol: "NASDAQ:SOLT",
      country: "US",
      totalHoldings: 1_250_000,
      entryValueUsd: 180_000_000,
      currentValueUsd: 225_000_000,
      pctOfTotalSupply: 0.25,
    },
    {
      entityType: "governments",
      name: "Sovereign Digital Reserve",
      symbol: null,
      country: "CH",
      totalHoldings: 250_000,
      entryValueUsd: null,
      currentValueUsd: 45_000_000,
      pctOfTotalSupply: 0.05,
    },
  ],
  source: "coingecko",
  observedAt: 1_797_100_000_000,
  reason: null,
};

describe("TokenTreasuriesCard", () => {
  it("resolves SOL, BTC, and ETH (including wrappers) and returns null for non-treasury tokens", () => {
    expect(resolveTreasuryCoin("SOL", "solana")).toBe("solana");
    expect(resolveTreasuryCoin("JitoSOL", "jito-staked-sol")).toBe("solana");
    expect(resolveTreasuryCoin("mSOL", "msol")).toBe("solana");
    expect(resolveTreasuryCoin("cbBTC", "coinbase-wrapped-btc")).toBe("bitcoin");
    expect(resolveTreasuryCoin("WBTC", "wrapped-btc-wormhole")).toBe("bitcoin");
    expect(resolveTreasuryCoin("ETH", "ethereum")).toBe("ethereum");
    expect(resolveTreasuryCoin("wstETH", "wrapped-steth")).toBe("ethereum");

    expect(resolveTreasuryCoin("BONK", "bonk")).toBeNull();
    expect(resolveTreasuryCoin("JUP", "jupiter-exchange-solana")).toBeNull();
    expect(resolveTreasuryCoin("AAPLx", "apple-xstock")).toBeNull();
  });

  it("renders nothing for non-treasury tokens and renders full card with zero inline styles for SOL/BTC/ETH wrappers", () => {
    expect(markup(<TokenTreasuriesCard symbol="BONK" coingeckoId="bonk" />)).toBe("");

    const solHtml = markup(
      <TokenTreasuriesCard
        symbol="JitoSOL"
        coingeckoId="jito-staked-sol"
        initialData={SAMPLE_SOL_TREASURIES}
      />,
    );
    expect(solHtml).toContain("Public Treasuries (SOL)");
    expect(solHtml).toContain("underlying for JitoSOL");
    expect(solHtml).toContain("0.30% of supply");
    expect(solHtml).toContain("Solana Treasury Corp");
    expect(solHtml).toContain("NASDAQ:SOLT");
    expect(solHtml).toContain("Sovereign Digital Reserve");
    expect(solHtml).toContain('href="/explore?tab=markets&amp;section=treasuries"');
    expect(solHtml).toContain("Public treasury holdings provided by CoinGecko.");
    expect(solHtml).not.toMatch(/ style\s*=/);

    const failHtml = markup(
      <TokenTreasuriesCard
        symbol="cbBTC"
        coingeckoId="coinbase-wrapped-btc"
        initialData={{
          ...SAMPLE_SOL_TREASURIES,
          coin: "bitcoin",
          symbol: "BTC",
          source: null,
          ledger: [],
          reason: "unreachable",
        }}
      />,
    );
    expect(failHtml).toContain("Public Treasuries (BTC)");
    expect(failHtml).toContain("temporarily unavailable (unreachable)");
    expect(failHtml).not.toMatch(/ style\s*=/);
  });
});
