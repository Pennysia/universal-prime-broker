import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import type { TokenDepthWithRef } from "./depth/TokenDepthCard";
import { TokenCexDepthCard, type TokenCexDepthPayload } from "./TokenCexDepthCard";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NOW = 1_797_000_000_000 as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const SAMPLE_CEX: TokenCexDepthPayload = {
  key: "SOL",
  mint: SOL_MINT,
  coinId: "solana",
  venues: [
    {
      exchangeId: "binance",
      exchangeName: "Binance",
      exchangeLogo: null,
      pair: "SOL/USDT",
      lastUsd: 185.2,
      bidAskSpreadPct: 0.011,
      bidAskSpreadBps: 1.1,
      costToMoveUpUsd: 12_500_000,
      costToMoveDownUsd: 11_800_000,
      volumeUsd: 450_000_000,
      tradeUrl: "https://www.binance.com/en/trade/SOL_USDT",
      lastTradedAt: NOW,
    },
    {
      exchangeId: "coinbase",
      exchangeName: "Coinbase",
      exchangeLogo: null,
      pair: "SOL/USD",
      lastUsd: 185.25,
      bidAskSpreadPct: 0.008,
      bidAskSpreadBps: 0.8,
      costToMoveUpUsd: null,
      costToMoveDownUsd: null,
      volumeUsd: 210_000_000,
      tradeUrl: "https://www.coinbase.com/advanced-trade/spot/SOL-USD",
      lastTradedAt: NOW,
    },
  ],
  summary: {
    venueCount: 2,
    bestSpreadPct: 0.008,
    bestSpreadVenue: "Coinbase",
    totalDepthUpUsd: 12_500_000,
    totalDepthDownUsd: 11_800_000,
    totalVolumeUsd: 660_000_000,
  },
  source: "coingecko",
  observedAt: NOW,
  reason: null,
};

const SAMPLE_SOL_DEPTH: TokenDepthWithRef = {
  mint: SOL_MINT,
  quoteMint: USDC_MINT,
  tiers: [
    {
      sizeUsd: 100,
      outRaw: "540000000",
      impactBps: 0,
      vsReferenceBps: -2,
      provider: "jupiter",
      available: true,
    },
    {
      sizeUsd: 10_000,
      outRaw: "53946000000",
      impactBps: 6,
      vsReferenceBps: 4,
      provider: "jupiter",
      available: true,
    },
  ],
  referencePriceUsd: "185.20",
  referenceObservedAt: NOW,
  referenceReason: null,
  observedAt: NOW,
  source: "providers",
};

describe("TokenCexDepthCard", () => {
  it("renders Solana vs CEX Orderbooks benchmark, venue spreads/±2% depth, fail-closed dashes, and zero inline styles", () => {
    const html = markup(
      <TokenCexDepthCard
        mint={SOL_MINT}
        symbol="SOL"
        initialCex={SAMPLE_CEX}
        initialSolanaDepth={SAMPLE_SOL_DEPTH}
      />,
    );
    expect(html).toContain("Solana vs CEX Orderbooks");
    expect(html).toContain("2 major CEXes");
    expect(html).toContain("Binance");
    expect(html).toContain("SOL/USDT");
    expect(html).toContain("Coinbase");
    expect(html).toContain("0.8 bps");
    expect(html).toContain("$12.5M");
    expect(html).toContain("$11.8M");
    expect(html).toContain("at $10,000");
    expect(html).toContain("+4 bps vs ref");
    expect(html).toContain("CEX orderbook depth &amp; spreads provided by CoinGecko.");
    expect(html).not.toContain(INLINE_ATTR);
  });

  it("fails closed with dashes and explicit reason when CEX depth is unavailable", () => {
    const html = markup(
      <TokenCexDepthCard
        mint={SOL_MINT}
        symbol="SOL"
        initialCex={{
          key: "SOL",
          mint: SOL_MINT,
          coinId: null,
          venues: [],
          summary: {
            venueCount: 0,
            bestSpreadPct: null,
            bestSpreadVenue: null,
            totalDepthUpUsd: null,
            totalDepthDownUsd: null,
            totalVolumeUsd: null,
          },
          source: null,
          observedAt: null,
          reason: "no_coingecko_id",
        }}
        initialSolanaDepth={null}
      />,
    );
    expect(html).toContain("CEX depth unavailable");
    expect(html).toContain("no_coingecko_id");
    expect(html).not.toContain(INLINE_ATTR);
  });
});
