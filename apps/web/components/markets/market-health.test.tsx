import type { WalletBalances } from "@upb/core/contract/balances";
import { lamports, raw, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import type { TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import {
  buildHealthUrl,
  formatMaxLeverage,
  formatSignedPct,
  isHealthWire,
  type MarketHealthWire,
  pctTone,
  resolveSubmarketFilter,
  sectorBarScaleMax,
  shortSectorLabel,
} from "./health-types";
import { MarketHealthTerminal, parseHealthParamsFromSearch } from "./MarketHealthTerminal";
import { MarketsHub } from "./MarketsHub";

const WALLET = testKeypair(81);

function requireToken(symbol: string) {
  const found = REVIEWED_TOKENS.find((t) => t.symbol === symbol);
  if (found === undefined) throw new Error(`missing reviewed token ${symbol}`);
  return found;
}

const SOL = requireToken("SOL");
const USDC = requireToken("USDC");

const SAMPLE_HEALTH: MarketHealthWire = {
  scope: "global",
  industry: "layer1",
  submarket: "layer-1",
  submarketName: "Layer 1",
  observedAt: 1_760_000_000_000,
  source: "coingecko",
  macro: {
    totalMarketCapUsd: 2_850_000_000_000,
    totalVolume24hUsd: 112_000_000_000,
    marketCapChange24hPct: 2.34,
    btcDominancePct: 57.2,
    ethDominancePct: 11.8,
    solDominancePct: 4.1,
    activeCryptocurrencies: 14_200,
    defiMarketCapUsd: 118_000_000_000,
    defiDominancePct: 4.14,
  },
  benchmarks: [
    {
      id: "bitcoin",
      symbol: "BTC",
      name: "Bitcoin",
      priceUsd: 95_200,
      change24hPct: 1.45,
      tradeHref: "/t/cbBTC",
    },
    {
      id: "ethereum",
      symbol: "ETH",
      name: "Ethereum",
      priceUsd: 3_180,
      change24hPct: -0.62,
      tradeHref: "/t/WETH",
    },
    {
      id: "solana",
      symbol: "SOL",
      name: "Solana",
      priceUsd: 185.5,
      change24hPct: 4.82,
      tradeHref: "/t/SOL",
    },
    {
      id: "defi",
      symbol: "DeFi",
      name: "DeFi",
      priceUsd: null,
      change24hPct: -1.15,
      tradeHref: null,
    },
  ],
  industries: [
    {
      id: "layer1",
      name: "Layer 1",
      marketCapUsd: 2_100_000_000_000,
      change24hPct: 1.9,
      volume24hUsd: 62_000_000_000,
      submarkets: [],
    },
  ],
  sectors: [
    {
      id: "layer-1",
      name: "Layer 1",
      industryId: "layer1",
      industryName: "Layer 1",
      marketCapUsd: 2_100_000_000_000,
      change24hPct: 2.45,
      volume24hUsd: 60_000_000_000,
      top3Logos: [],
    },
    {
      id: "decentralized-finance-defi",
      name: "DeFi",
      industryId: "defi",
      industryName: "DeFi",
      marketCapUsd: 118_000_000_000,
      change24hPct: -1.85,
      volume24hUsd: 8_200_000_000,
      top3Logos: [],
    },
  ],
  breadth: {
    upCount: 68,
    downCount: 32,
    flatCount: 0,
    totalCount: 100,
    nearAthCount: 11,
    nearLowCount: 7,
    bigGainersCount: 9,
    bigLosersCount: 4,
  },
  mapGroups: [
    {
      id: "layer-1",
      name: "Layer 1",
      industryId: "layer1",
      change24hPct: 2.45,
      marketCapUsd: 2_100_000_000_000,
      volume24hUsd: 60_000_000_000,
      tokens: [
        {
          id: "bitcoin",
          symbol: "BTC",
          name: "Bitcoin",
          logoUrl: null,
          priceUsd: 95_200,
          change1hPct: 0.4,
          change24hPct: 1.45,
          change7dPct: 5.2,
          marketCapUsd: 1_880_000_000_000,
          volume24hUsd: 35_000_000_000,
          athChangePct: -6.1,
          tradeHref: "/t/cbBTC",
          hasPerp: true,
          submarketId: "layer-1",
          submarketName: "Layer 1",
          industryId: "layer1",
        },
        {
          id: "solana",
          symbol: "SOL",
          name: "Solana",
          logoUrl: null,
          priceUsd: 185.5,
          change1hPct: 0.85,
          change24hPct: 4.82,
          change7dPct: 11.4,
          marketCapUsd: 92_000_000_000,
          volume24hUsd: 4_800_000_000,
          athChangePct: -18.2,
          tradeHref: "/t/SOL",
          hasPerp: true,
          submarketId: "layer-1",
          submarketName: "Layer 1",
          industryId: "layer1",
        },
      ],
    },
    {
      id: "decentralized-finance-defi",
      name: "DeFi",
      industryId: "defi",
      change24hPct: -1.85,
      marketCapUsd: 118_000_000_000,
      volume24hUsd: 8_200_000_000,
      tokens: [
        {
          id: "jupiter-exchange-solana",
          symbol: "JUP",
          name: "Jupiter",
          logoUrl: null,
          priceUsd: 0.94,
          change1hPct: -0.3,
          change24hPct: -2.4,
          change7dPct: 3.1,
          marketCapUsd: 2_500_000_000,
          volume24hUsd: 290_000_000,
          athChangePct: -45.0,
          tradeHref: "/t/JUP",
          hasPerp: true,
          submarketId: "decentralized-finance-defi",
          submarketName: "DeFi",
          industryId: "defi",
        },
      ],
    },
  ],
  watchlist: [
    {
      id: "solana",
      symbol: "SOL",
      name: "Solana",
      logoUrl: null,
      priceUsd: 185.5,
      change24hPct: 4.82,
      volume24hUsd: 4_800_000_000,
      tradeHref: "/t/SOL",
      maxPerpLeverage: 20,
      badges: ["Trending #1", "Near ATH"],
    },
  ],
  gainers: [
    {
      id: "solana",
      symbol: "SOL",
      name: "Solana",
      logoUrl: null,
      priceUsd: 185.5,
      change24hPct: 4.82,
      volume24hUsd: 4_800_000_000,
      marketCapUsd: 92_000_000_000,
      tradeHref: "/t/SOL",
    },
  ],
  losers: [
    {
      id: "jupiter-exchange-solana",
      symbol: "JUP",
      name: "Jupiter",
      logoUrl: null,
      priceUsd: 0.94,
      change24hPct: -2.4,
      volume24hUsd: 290_000_000,
      marketCapUsd: 2_500_000_000,
      tradeHref: "/t/JUP",
    },
  ],
  mostActive: [
    {
      id: "bitcoin",
      symbol: "BTC",
      name: "Bitcoin",
      logoUrl: null,
      priceUsd: 95_200,
      change24hPct: 1.45,
      volume24hUsd: 35_000_000_000,
      marketCapUsd: 1_880_000_000_000,
      tradeHref: "/t/cbBTC",
    },
  ],
};

describe("health-types helpers", () => {
  it("formats signed percentages, builds scoped health URLs, and validates wire payloads", () => {
    expect(formatSignedPct(4.82)).toBe("+4.82%");
    expect(formatMaxLeverage(20)).toBe("20x");
    expect(formatMaxLeverage(10.8)).toBe("10x");
    expect(formatMaxLeverage(1)).toBeNull();
    expect(formatMaxLeverage(null)).toBeNull();
    expect(formatSignedPct(-1.85)).toBe("−1.85%");
    expect(formatSignedPct(null)).toBe("—");
    expect(pctTone(1)).toBe("up");
    expect(pctTone(-0.1)).toBe("down");
    expect(pctTone(0)).toBe("flat");
    expect(buildHealthUrl({ scope: "solana", industry: "defi", submarket: "perpetuals" })).toBe(
      "/api/v1/market/health?scope=solana&industry=defi&submarket=perpetuals",
    );
    expect(isHealthWire(SAMPLE_HEALTH)).toBe(true);
    expect(isHealthWire({ scope: "global" })).toBe(false);
    expect(shortSectorLabel("decentralized-finance-defi", "Decentralized Finance (DeFi)")).toBe(
      "DeFi",
    );
    expect(shortSectorLabel("decentralized-exchange", "Decentralized Exchange (DEX)")).toBe("DEX");
    expect(shortSectorLabel("real-world-assets-rwa", "Real World Assets (RWA)")).toBe("RWA");
    expect(shortSectorLabel("smart-contract-platform", "Smart Contract Platform")).toBe("Smart L1");
    expect(shortSectorLabel("tokenized-stock", "Tokenized Stock")).toBe("Stock");
    expect(sectorBarScaleMax([0.4, -0.8, 1.1, 1.5, 2.2, 75.5])).toBe(2.5);
    expect(
      parseHealthParamsFromSearch("?scope=solana&submarket=decentralized-finance-defi"),
    ).toEqual({
      scope: "solana",
      submarket: "decentralized-finance-defi",
    });
    expect(parseHealthParamsFromSearch("?scope=bad&submarket=../etc/passwd")).toEqual({
      scope: null,
      submarket: null,
    });
    // Clearing back to All or toggling off a selected segment clears both industry and submarket.
    expect(resolveSubmarketFilter(null, "layer-1", SAMPLE_HEALTH.sectors)).toEqual({
      industry: "layer1",
      submarket: "layer-1",
    });
    expect(resolveSubmarketFilter("layer-1", null, SAMPLE_HEALTH.sectors)).toEqual({
      industry: null,
      submarket: null,
    });
    expect(resolveSubmarketFilter("layer-1", "layer-1", SAMPLE_HEALTH.sectors)).toEqual({
      industry: null,
      submarket: null,
    });
    expect(
      resolveSubmarketFilter("layer-1", "decentralized-finance-defi", SAMPLE_HEALTH.sectors),
    ).toEqual({
      industry: "defi",
      submarket: "decentralized-finance-defi",
    });
  });
});

describe("MarketHealthTerminal & MarketsHub SSR markup", () => {
  it("renders all 4 levels (top bar, sectors, breadth, SVG treemap, holdings, watchlist, movers) with zero inline styles", () => {
    const balances: WalletBalances = {
      owner: WALLET.wallet,
      lamports: lamports(2_000_000_000n),
      tokens: { [USDC.mint]: raw(250_000_000n) },
      fetchedAt: unixMs(1_760_000_000_000),
    };
    const marketRows: TokenMarketData[] = [
      {
        mint: SOL.mint,
        priceUsd: 185.5,
        change1hPct: 0.85,
        change24hPct: 4.82,
        change7dPct: 11.4,
        volume24hUsd: 4_800_000_000,
        marketCapUsd: 92_000_000_000,
        high24hUsd: 190.0,
        low24hUsd: 176.0,
        sparkline7d: [],
        observedAt: unixMs(1_760_000_000_000),
      },
      {
        mint: USDC.mint,
        priceUsd: 1.0,
        change1hPct: 0.0,
        change24hPct: 0.0,
        change7dPct: 0.0,
        volume24hUsd: 10_000_000_000,
        marketCapUsd: 60_000_000_000,
        high24hUsd: 1.0,
        low24hUsd: 1.0,
        sparkline7d: [],
        observedAt: unixMs(1_760_000_000_000),
      },
    ];

    const html = markup(
      <MarketHealthTerminal
        initialHealth={SAMPLE_HEALTH}
        initialBalances={balances}
        initialMarket={marketRows}
      />,
    );

    expect(html).toContain("24/7 live · CoinGecko");
    expect(html).toContain("All Crypto");
    expect(html).toContain("Solana");
    expect(html).toContain("RWA");
    expect(html).toContain("BTC");
    expect(html).toContain("Sectors");
    expect(html).toContain("Breadth");
    expect(html).toContain("Near ATH");
    expect(html).toContain("Near 24h low");
    expect(html).toContain("Market map");
    expect(html).toContain('viewBox="0 0 920 560"');
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain("Your holdings");
    expect(html).toContain("$371.00");
    expect(html).toContain("Tokens to watch");
    expect(html).toContain("Trending #1");
    expect(html).toContain(">20x</span>");
    expect(html).not.toContain("Perps live");
    expect(html).toContain("Top Gainers");
    expect(html).toContain("Top Losers");
    expect(html).toContain("Most Active");
    expect(html).toContain("More ›");
    expect(html).toContain('href="/explore?tab=rankings#gainers"');
    expect(html).toContain('href="/explore?tab=rankings#losers"');
    expect(html).toContain('href="/explore?tab=rankings#trending"');
    expect(html).toContain("$35.0B");
    expect(html).not.toMatch(/ style\s*=/);
    // Deduplicated breadcrumb chip when industry name === submarket name ("Layer 1").
    expect(html.match(/Clear (industry|submarket) filter/g)).toHaveLength(1);

    // Defaults to Solana scope when mounted without an explicit initialHealth scope.
    const defaultHtml = markup(<MarketHealthTerminal initialHealth={null} />);
    expect(defaultHtml).toContain('aria-pressed="true" class="');
    expect(defaultHtml).toMatch(/aria-pressed="true"[^>]*>Solana<\/button>/);
    expect(defaultHtml).toContain(">Solana</span>");
  });

  it("mounts MarketHealthTerminal cleanly inside MarketsHub Overview tab", () => {
    const html = markup(<MarketsHub initialHealth={SAMPLE_HEALTH} initialIntelligence={null} />);
    expect(html).toContain(">Overview</button>");
    expect(html).toContain("Market map");
    expect(html).toContain("Trending #1");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
