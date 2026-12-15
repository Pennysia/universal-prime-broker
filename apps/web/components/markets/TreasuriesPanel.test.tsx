import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { buildMarketsUrl, MarketsHub, parseMarketsSectionFromUrl } from "./MarketsHub";
import { RwaDeskPanel, type RwasWire } from "./RwaDeskPanel";
import { TreasuriesPanel, type TreasuriesWire } from "./TreasuriesPanel";

const NOW = 1_797_100_000_000;

const SAMPLE_RWAS: RwasWire = {
  markets: [
    {
      id: "apple-xstock",
      symbol: "AAPLX",
      name: "Apple xStock",
      category: "equities",
      assetClass: "Tokenized Stocks",
      issuer: "Backed",
      chain: "solana",
      logoUrl: "https://coin-images.coingecko.com/coins/images/1/small/aaplx.png",
      priceUsd: 229.4,
      marketCapUsd: 95_000_000,
      volume24hUsd: 8_400_000,
      change24hPct: 1.45,
      yieldPct: null,
      tradableOnSolana: true,
      solanaSymbol: "AAPLx",
      tradeHref: "/t/AAPLx",
    },
    {
      id: "pax-gold",
      symbol: "PAXG",
      name: "PAX Gold",
      category: "commodities",
      assetClass: "Commodities",
      issuer: "Paxos",
      chain: "ethereum",
      logoUrl: null,
      priceUsd: 2650.5,
      marketCapUsd: 600_000_000,
      volume24hUsd: 42_000_000,
      change24hPct: -0.22,
      yieldPct: null,
      tradableOnSolana: false,
      solanaSymbol: null,
      tradeHref: null,
    },
  ],
  summary: {
    totalMarkets: 2,
    solanaTradableCount: 1,
    totalMarketCapUsd: 695_000_000,
    totalVolume24hUsd: 50_400_000,
  },
  source: "coingecko",
  observedAt: NOW,
  reason: null,
};

const SAMPLE_TREASURIES: TreasuriesWire = {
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
    observedAt: NOW,
    reason: null,
  },
  governments: {
    entityType: "governments",
    holderCount: 1,
    totalHoldings: 250_000,
    totalValueUsd: 45_000_000,
    pctOfTotalSupply: 0.05,
    observedAt: NOW,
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
  observedAt: NOW,
  reason: null,
};

describe("Markets institutional tabs (RwaDeskPanel, TreasuriesPanel, MarketsHub)", () => {
  it("parses and builds ?tab=treasuries URLs and routes legacy ?tab=rwa to overview", () => {
    expect(parseMarketsSectionFromUrl("?tab=rwa", "")).toBe("overview");
    expect(parseMarketsSectionFromUrl("?tab=rwas", "")).toBe("overview");
    expect(parseMarketsSectionFromUrl("?tab=treasuries", "")).toBe("treasuries");
    expect(parseMarketsSectionFromUrl("", "#rwa")).toBe("overview");
    expect(parseMarketsSectionFromUrl("", "#treasuries")).toBe("treasuries");
    expect(buildMarketsUrl("treasuries")).toBe("/markets?tab=treasuries");
    expect(buildMarketsUrl("treasuries", "all", true)).toBe(
      "/explore?tab=markets&section=treasuries",
    );
  });

  it("renders RwaDeskPanel with Trade on Solana CTA and fail-closed unavailable notice", () => {
    const html = markup(<RwaDeskPanel initialData={SAMPLE_RWAS} />);
    expect(html).toContain("Tokenized RWA Desk");
    expect(html).toContain("AAPLx");
    expect(html).toContain('href="/t/AAPLx"');
    expect(html).toContain("Trade on Solana");
    expect(html).toContain("PAXG");
    expect(html).toContain("Data provided by CoinGecko");
    expect(html).not.toMatch(/ style\s*=/);

    const failHtml = markup(
      <RwaDeskPanel
        initialData={{
          markets: [],
          summary: {
            totalMarkets: 0,
            solanaTradableCount: 0,
            totalMarketCapUsd: null,
            totalVolume24hUsd: null,
          },
          source: null,
          observedAt: null,
          reason: "unreachable",
        }}
      />,
    );
    expect(failHtml).toContain("temporarily unavailable (unreachable)");
  });

  it("renders TreasuriesPanel with SOL/BTC/ETH switcher, Companies vs Governments split, and MarketsHub integration", () => {
    const html = markup(<TreasuriesPanel initialData={SAMPLE_TREASURIES} />);
    expect(html).toContain("Public Treasuries Ledger");
    expect(html).toContain(">SOL</button>");
    expect(html).toContain(">BTC</button>");
    expect(html).toContain(">ETH</button>");
    expect(html).toContain("0.30%");
    expect(html).toContain("Solana Treasury Corp");
    expect(html).toContain("Sovereign Digital Reserve");
    expect(html).toContain("Companies:");
    expect(html).toContain("Governments:");
    expect(html).not.toMatch(/ style\s*=/);

    const embeddedHubHtml = markup(
      <MarketsHub
        embedded
        initialSection="treasuries"
        initialIntelligence={null}
        initialUniverse={null}
        initialTreasuries={SAMPLE_TREASURIES}
        nowMs={NOW}
      />,
    );
    expect(embeddedHubHtml).toContain('aria-label="Filter market data"');
    expect(embeddedHubHtml).not.toContain(">RWAs</button>");
    expect(embeddedHubHtml).toContain(">Treasuries</button>");
    expect(embeddedHubHtml).toContain('id="treasuries"');
    expect(embeddedHubHtml).not.toMatch(/ style\s*=/);

    const hubTreasuriesHtml = markup(
      <MarketsHub
        initialSection="treasuries"
        initialIntelligence={null}
        initialUniverse={null}
        initialTreasuries={SAMPLE_TREASURIES}
        nowMs={NOW}
      />,
    );
    expect(hubTreasuriesHtml).toContain('id="treasuries"');
    expect(hubTreasuriesHtml).toContain("Solana Treasury Corp");
    expect(hubTreasuriesHtml).not.toMatch(/ style\s*=/);
  });
});
