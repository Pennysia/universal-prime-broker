import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup, structure } from "../../../lib/ui/testing";
import { MultiRangeChart } from "./MultiRangeChart";
import { PriceAlertModal } from "./PriceAlertModal";
import { buildPixelDotField, PIXEL_DOT_LEVELS, pixelDotOpacity, pixelDotWidth } from "./pixel-dots";
import { TokenDepthCard } from "./TokenDepthCard";
import { TokenDepthTabs } from "./TokenDepthTabs";
import { TokenHoldersCard } from "./TokenHoldersCard";
import { TokenOrderbook } from "./TokenOrderbook";
import { TokenPoolsTable } from "./TokenPoolsTable";
import { TokenTradesTable } from "./TokenTradesTable";
import { ExplorerMenu, MobileBuyBar, TokenUtilityBar } from "./TokenUtilityBar";
import {
  formatDexName,
  formatImpactBps,
  formatRawBalance,
  formatTimeAgo,
  geckoTokenUrl,
  type OrderbookResponse,
  solanafmUrl,
  type TokenChartResponse,
  type TokenDepthResponse,
  type TokenHoldersResponse,
  type TokenPoolsResponse,
  type TokenTradesResponse,
} from "./types";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const POOL_ADDR = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const HOLDER_A = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const HOLDER_B = "11111111111111111111111111111111";
const VALID_SIG = "1".repeat(64);
const NOW_MS = Date.UTC(2026, 11, 11, 16, 0, 0) as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const SAMPLE_CHART: TokenChartResponse = {
  mint: SOL_MINT,
  range: "1D",
  poolAddress: POOL_ADDR,
  candles: [
    { t: NOW_MS - 3_600_000 * 3, o: 140, h: 144, l: 139, c: 142, v: 500_000 },
    { t: NOW_MS - 3_600_000 * 2, o: 142, h: 147, l: 141, c: 146, v: 750_000 },
    { t: NOW_MS - 3_600_000, o: 146, h: 151, l: 145, c: 149.5, v: 920_000 },
    { t: NOW_MS, o: 149.5, h: 155, l: 148, c: 154, v: 1_100_000 },
  ],
  priceSeries: [
    { t: NOW_MS - 3_600_000 * 3, p: 142 },
    { t: NOW_MS - 3_600_000 * 2, p: 146 },
    { t: NOW_MS - 3_600_000, p: 149.5 },
    { t: NOW_MS, p: 154 },
  ],
  overlays: {
    volume: [
      { t: NOW_MS - 3_600_000 * 3, v: 500_000 },
      { t: NOW_MS - 3_600_000 * 2, v: 750_000 },
      { t: NOW_MS - 3_600_000, v: 920_000 },
      { t: NOW_MS, v: 1_100_000 },
    ],
    volumePeriodMs: 3_600_000,
    volumeSource: "geckoterminal",
    marketCap: [
      { t: NOW_MS - 3_600_000 * 3, v: 84_000_000_000 },
      { t: NOW_MS, v: 91_000_000_000 },
    ],
    supply: [
      { t: NOW_MS - 3_600_000 * 3, v: 591_000_000 },
      { t: NOW_MS, v: 591_500_000 },
    ],
  },
  source: "geckoterminal",
  observedAt: NOW_MS,
  reason: null,
};

const EMPTY_CHART: TokenChartResponse = {
  mint: SOL_MINT,
  range: "1D",
  poolAddress: null,
  candles: [],
  source: null,
  observedAt: null,
  reason: "No active pool found",
};

const SAMPLE_POOLS: TokenPoolsResponse = {
  mint: SOL_MINT,
  pools: [
    {
      address: POOL_ADDR,
      dex: "raydium-clmm",
      baseSymbol: "SOL",
      quoteSymbol: "USDC",
      priceUsd: 154.25,
      reserveUsd: 42_500_000,
      volume24hUsd: 18_200_000,
      priceChange24hPct: 4.15,
    },
  ],
  source: "geckoterminal",
  observedAt: NOW_MS,
};

const SAMPLE_TRADES: TokenTradesResponse = {
  mint: SOL_MINT,
  poolAddress: POOL_ADDR,
  trades: [
    {
      txHash: VALID_SIG,
      blockTime: (NOW_MS - 90_000) as UnixMs,
      side: "buy",
      volumeUsd: 12_450.5,
      priceUsd: 154.2,
      fromAmount: "12450500000",
      toAmount: "80742542153",
      poolAddress: POOL_ADDR,
    },
    {
      txHash: VALID_SIG,
      blockTime: (NOW_MS - 180_000) as UnixMs,
      side: "sell",
      volumeUsd: 3_100,
      priceUsd: 153.9,
      fromAmount: "20142949967",
      toAmount: "3100000000",
      poolAddress: POOL_ADDR,
    },
  ],
  source: "geckoterminal",
  observedAt: NOW_MS,
};

const SAMPLE_HOLDERS: TokenHoldersResponse = {
  mint: SOL_MINT,
  supplyRaw: "1000000000000000",
  decimals: 9,
  holders: [
    { address: HOLDER_A, amountRaw: "125000000000000", pct: 12.5 },
    { address: HOLDER_B, amountRaw: "75000000000000", pct: 7.5 },
  ],
  top10Pct: 20,
  observedAt: NOW_MS,
  source: "solana_rpc",
};

const SAMPLE_DEPTH: TokenDepthResponse = {
  mint: SOL_MINT,
  quoteMint: USDC_MINT,
  tiers: [
    { sizeUsd: 100, outRaw: "648000000", impactBps: 0, provider: "jupiter", available: true },
    { sizeUsd: 1000, outRaw: "6475000000", impactBps: 8, provider: "raydium", available: true },
    { sizeUsd: 10000, outRaw: "64300000000", impactBps: 77, provider: "jupiter", available: true },
    { sizeUsd: 50000, outRaw: null, impactBps: null, provider: null, available: false },
  ],
  observedAt: NOW_MS,
  source: "providers",
};

const SAMPLE_ORDERBOOK: OrderbookResponse = {
  mint: SOL_MINT,
  symbol: "SOL",
  mode: "l2",
  venue: "pacifica+phoenix",
  bids: [
    { price: 153.95, size: 120.5, total: 120.5 },
    { price: 153.9, size: 250, total: 370.5 },
  ],
  asks: [
    { price: 154.05, size: 95.25, total: 95.25 },
    { price: 154.1, size: 180, total: 275.25 },
  ],
  midPrice: 154,
  spreadBps: 6.5,
  observedAt: NOW_MS,
  source: "pacifica+phoenix",
  reason: null,
};

describe("MultiRangeChart and TokenOrderbook", () => {
  it("renders 6 timeframe pills, multi-series overlay checkboxes (Price+Volume on), dot-matrix LED paths, and volume bars", () => {
    const dots = buildPixelDotField(
      [
        { x: 10, y: 80 },
        { x: 120, y: 40 },
        { x: 240, y: 60 },
      ],
      { x: 0, y: 0, width: 250, height: 120 },
      6,
    );
    expect(dots.levels).toHaveLength(PIXEL_DOT_LEVELS);
    expect(dots.levels[0]).toMatch(/^M[\d.]+ [\d.]+h0/);
    expect(dots.end).not.toBeNull();
    expect(pixelDotWidth(0)).toBeCloseTo(3.08, 2);
    expect(pixelDotWidth(PIXEL_DOT_LEVELS - 1)).toBeCloseTo(0.98, 2);
    expect(pixelDotOpacity(0)).toBe(1);
    expect(pixelDotOpacity(1)).toBeCloseTo(0.34, 2);

    const html = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={154}
        initialData={SAMPLE_CHART}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    for (const tf of ["1H", "1D", "1W", "1M", "1Y", "All"]) {
      expect(html).toContain('role="tab"');
      expect(html).toContain(`>${tf}</button>`);
    }
    for (const label of [
      "Price",
      "Market cap",
      "Holders",
      "Circulation",
      "Volume",
      "Liquidity",
      "Traders",
    ]) {
      expect(html).toContain(`>${label}<`);
    }
    expect(html).toContain("Compare");
    expect(html).not.toContain('aria-label="Dot matrix chart"');
    expect(html).not.toContain('aria-label="Candlestick chart"');
    expect(html).toContain('aria-label="Show orderbook"');
    expect(html).toContain("<svg");
    expect(html).toContain("<path");
    expect(html).toContain('vector-effect="non-scaling-stroke"');
    expect(html).toContain("<rect");
    expect(html).toContain("Source: CoinGecko");
    expect(html).toContain("Vol: GeckoTerminal");
    expect(html).toContain(`https://www.geckoterminal.com/solana/pools/${POOL_ADDR}`);
    expect(html).not.toContain("Pacifica + Phoenix L2");
  });

  it("renders live L2 orderbook split-pane only when open and fails closed without inline styles", () => {
    const closedHtml = markup(
      <TokenOrderbook mint={SOL_MINT} symbol="SOL" open={false} initialData={SAMPLE_ORDERBOOK} />,
    );
    expect(closedHtml).toBe("");

    const openHtml = markup(
      <TokenOrderbook mint={SOL_MINT} symbol="SOL" open={true} initialData={SAMPLE_ORDERBOOK} />,
    );
    expect(openHtml).not.toContain(INLINE_ATTR);
    expect(openHtml).toContain("Amount SOL");
    expect(openHtml).toContain("Total SOL");
    expect(openHtml).toContain("Pacifica + Phoenix L2");
    expect(openHtml).toContain('aria-label="Orderbook venue"');
    for (const v of ["All", "Pacifica", "Phoenix", "Bulk", "Bullet", "Imperial", "Velocity"])
      expect(openHtml).toContain(`>${v}</button>`);
    for (const v of ["Hyperliquid", "Aster", "Backpack"])
      expect(openHtml).not.toContain(`>${v}</button>`);
    for (const s of ["Spread: $0.10 (0.07%)", "154.05", "153.95", "<rect"])
      expect(openHtml).toContain(s);
  });

  it("fails closed with an explicit empty state when candles are unavailable", () => {
    const html = structure(
      <MultiRangeChart mint={SOL_MINT} symbol="SOL" initialData={EMPTY_CHART} />,
    );
    expect(html).not.toContain('role="img"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Chart data unavailable for 1D");
    expect(html).toContain("No active pool found");
    expect(html).toContain("Source: Unavailable");
  });
});

describe("TokenPoolsTable", () => {
  it("renders accessible pools table with DEX, pair, metrics, and GeckoTerminal link", () => {
    const html = markup(
      <TokenPoolsTable mint={SOL_MINT} symbol="SOL" initialData={SAMPLE_POOLS} />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("<table");
    expect(html).toContain('aria-label="SOL liquidity pools"');
    expect(html).toContain("Raydium CLMM");
    expect(html).toContain("SOL / USDC");
    expect(html).toContain("$154.25");
    expect(html).toContain("$42.5M");
    expect(html).toContain("$18.2M");
    expect(html).toContain("4.15%");
    expect(html).toContain(`https://www.geckoterminal.com/solana/pools/${POOL_ADDR}`);
  });

  it("renders a fail-closed empty state when no pools are reported", () => {
    const html = structure(
      <TokenPoolsTable mint={SOL_MINT} symbol="SOL" initialData={{ ...SAMPLE_POOLS, pools: [] }} />,
    );
    expect(html).not.toContain("<table");
    expect(html).toContain("No active liquidity pools reported for SOL.");
  });
});

describe("TokenTradesTable", () => {
  it("renders Buy/Sell pills, USD volume, price, relative age, and Solscan tx links", () => {
    const html = markup(
      <TokenTradesTable mint={SOL_MINT} symbol="SOL" initialData={SAMPLE_TRADES} nowMs={NOW_MS} />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain('aria-label="SOL recent trades"');
    expect(html).toContain(">Buy<");
    expect(html).toContain(">Sell<");
    expect(html).toContain("$12,450.50");
    expect(html).toContain("$154.20");
    expect(html).toContain("90 s ago");
    expect(html).toContain("3 min ago");
    expect(html).toContain(`https://solscan.io/tx/${VALID_SIG}`);
  });

  it("renders a fail-closed empty state when no trades are reported", () => {
    const html = structure(
      <TokenTradesTable
        mint={SOL_MINT}
        symbol="SOL"
        initialData={{ ...SAMPLE_TRADES, trades: [] }}
        nowMs={NOW_MS}
      />,
    );
    expect(html).not.toContain("<table");
    expect(html).toContain("No recent trades reported for SOL.");
  });
});

describe("TokenHoldersCard", () => {
  it("renders pure-SVG horizontal concentration bar and top holders table with Solscan links", () => {
    const html = markup(
      <TokenHoldersCard mint={SOL_MINT} symbol="SOL" initialData={SAMPLE_HOLDERS} />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("<svg");
    expect(html).toContain("<rect");
    expect(html).toContain("20.00%");
    expect(html).toContain("80.00%");
    expect(html).toContain("1,000,000 SOL");
    expect(html).toContain("125,000 SOL");
    expect(html).toContain(`https://solscan.io/account/${HOLDER_A}`);
    expect(html).toContain(`https://solscan.io/account/${HOLDER_B}`);
  });

  it("renders a fail-closed empty state when no holders are reported", () => {
    const html = structure(
      <TokenHoldersCard
        mint={SOL_MINT}
        symbol="SOL"
        initialData={{ ...SAMPLE_HOLDERS, holders: [] }}
      />,
    );
    expect(html).not.toContain("<svg");
    expect(html).toContain("No holder distribution reported for SOL.");
  });
});

describe("TokenDepthCard", () => {
  it("renders all 4 USDC tiers, best providers, bps impact SVG bars, and explicit Unavailable", () => {
    const html = markup(
      <TokenDepthCard mint={SOL_MINT} symbol="SOL" decimals={9} initialData={SAMPLE_DEPTH} />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("$100");
    expect(html).toContain("$1,000");
    expect(html).toContain("$10,000");
    expect(html).toContain("$50,000");
    expect(html).toContain("Jupiter");
    expect(html).toContain("Raydium");
    expect(html).toContain("0.0 bps");
    expect(html).toContain("8.0 bps");
    expect(html).toContain("77.0 bps");
    expect(html).toContain("Unavailable");
    expect(html).toContain("<svg");
  });

  it("renders a fail-closed empty state when no tiers are available", () => {
    const html = structure(
      <TokenDepthCard mint={SOL_MINT} symbol="SOL" initialData={{ ...SAMPLE_DEPTH, tiers: [] }} />,
    );
    expect(html).not.toContain("<table");
    expect(html).toContain("No depth quotes available for SOL.");
  });
});

describe("TokenUtilityBar, ExplorerMenu, PriceAlertModal, MobileBuyBar", () => {
  it("renders utility strip with CopyAddress, ExplorerMenu, PriceAlertButton, and MobileBuyBar", () => {
    const html = markup(
      <TokenUtilityBar
        mint={SOL_MINT}
        symbol="SOL"
        referencePool={POOL_ADDR}
        currentPriceUsd={154.25}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain('role="toolbar"');
    expect(html).toContain(`Copy address ${SOL_MINT}`);
    expect(html).toContain("Explorers");
    expect(html).toContain("Price alert");
    expect(html).toContain("Buy SOL");
    expect(html).toContain("Sell SOL");
    expect(html).toContain("$154.25");
  });

  it("renders ExplorerMenu links for Solscan, SolanaFM, and GeckoTerminal when open", () => {
    const html = markup(
      <ExplorerMenu mint={SOL_MINT} symbol="SOL" referencePool={POOL_ADDR} defaultOpen />,
    );
    expect(html).toContain('role="menu"');
    expect(html).toContain(`https://solscan.io/token/${SOL_MINT}`);
    expect(html).toContain(`https://solana.fm/address/${SOL_MINT}`);
    expect(html).toContain(`https://www.geckoterminal.com/solana/tokens/${SOL_MINT}`);
    expect(html).toContain(`https://www.geckoterminal.com/solana/pools/${POOL_ADDR}`);
  });

  it("renders PriceAlertModal with above/below controls when enabled, and disabled notice when off", () => {
    const enabledHtml = markup(
      <PriceAlertModal
        open
        mint={SOL_MINT}
        symbol="SOL"
        currentPriceUsd={154}
        initialVapid={{ enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEuiBIa" }}
        onClose={() => undefined}
      />,
    );
    expect(enabledHtml).not.toContain(INLINE_ATTR);
    expect(enabledHtml).toContain("<dialog");
    expect(enabledHtml).toContain('aria-modal="true"');
    expect(enabledHtml).toContain("Above");
    expect(enabledHtml).toContain("Below");
    expect(enabledHtml).toContain("Target price (USD)");
    expect(enabledHtml).toContain("Create alert");

    const disabledHtml = markup(
      <PriceAlertModal
        open
        mint={SOL_MINT}
        symbol="SOL"
        initialVapid={{ enabled: false }}
        onClose={() => undefined}
      />,
    );
    expect(disabledHtml).toContain("Price alerts are currently disabled on this server.");
    expect(disabledHtml).not.toContain("Create alert");
  });

  it("renders MobileBuyBar with Buy and Sell triggers", () => {
    const html = structure(<MobileBuyBar symbol="JUP" priceUsd={1.12} />);
    expect(html).toContain("Buy JUP");
    expect(html).toContain("Sell JUP");
    expect(html).toContain("$1.12");
  });
});

describe("TokenDepthTabs", () => {
  it("renders Markets, Trades, Holders, and Depth tabs with ARIA roles and active panel", () => {
    const html = markup(
      <TokenDepthTabs
        mint={SOL_MINT}
        symbol="SOL"
        decimals={9}
        defaultTab="depth"
        initialPools={SAMPLE_POOLS}
        initialTrades={SAMPLE_TRADES}
        initialHolders={SAMPLE_HOLDERS}
        initialDepth={SAMPLE_DEPTH}
        nowMs={NOW_MS}
      />,
    );
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain('role="tablist"');
    for (const label of ["Markets", "Trades", "Holders", "Depth"]) {
      expect(html).toContain(`>${label}</button>`);
    }
    expect(html).toContain('id="depth-tab-depth"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("Execution depth");
    expect(html).toContain("Raydium CLMM");
    expect(html).toContain("Top holders");
  });
});

describe("depth formatting helpers", () => {
  it("formats dex labels, bigint balances, impact bps, relative ages, and safe explorer URLs", () => {
    expect(formatDexName("raydium-clmm")).toBe("Raydium CLMM");
    expect(formatDexName("custom-dex")).toBe("Custom Dex");
    expect(formatRawBalance("123456789000", 6)).toBe("123,456");
    expect(formatRawBalance("not-a-number", 6)).toBe("—");
    expect(formatImpactBps(12)).toBe("12.0 bps");
    expect(formatImpactBps(250)).toBe("2.50 %");
    expect(formatImpactBps(null)).toBe("—");
    expect(formatTimeAgo(NOW_MS - 30_000, NOW_MS)).toBe("30 s ago");
    expect(formatTimeAgo(NOW_MS - 3 * 86_400_000, NOW_MS)).toBe("3 d ago");
    expect(solanafmUrl(SOL_MINT)).toBe(`https://solana.fm/address/${SOL_MINT}`);
    expect(solanafmUrl("invalid")).toBeNull();
    expect(geckoTokenUrl(SOL_MINT)).toBe(`https://www.geckoterminal.com/solana/tokens/${SOL_MINT}`);
    expect(geckoTokenUrl("invalid")).toBeNull();
  });
});
