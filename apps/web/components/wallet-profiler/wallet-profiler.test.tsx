import { describe, expect, it, vi } from "vitest";
import { markup } from "../../lib/ui/testing";
import { WalletProfilerView } from "./WalletProfilerView";
import {
  ANALYST_TIER_REQUIRED_COPY,
  formatDecimalAmount,
  formatSignedUsdValue,
  type WalletIntelWire,
} from "./wallet-intel-api";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const ADDR = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const COUNTERPARTY = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOW = 1_797_000_000_000;

const SAMPLE_INTEL: WalletIntelWire = {
  wallet: ADDR,
  observedAt: NOW,
  tierRequired: false,
  summary: {
    totalRealizedPnlUsd: 18_420.5,
    totalUnrealizedPnlUsd: -1_250.25,
    totalValueUsd: 54_000,
    winRatePct: 66.7,
    winningTokens: 4,
    evaluatedTokens: 6,
    totalVolumeUsd: 245_000,
    totalTrades: 31,
    totalTokens: 5,
  },
  tokenStats: [
    {
      address: "So11111111111111111111111111111111111111112",
      name: "Solana",
      symbol: "SOL",
      reviewedSymbol: "SOL",
      decimals: 9,
      realizedPnlUsd: 12_000,
      unrealizedPnlUsd: -500,
      avgBuyPriceUsd: 110,
      avgSellPriceUsd: 155,
      totalBuyCount: 5,
      totalSellCount: 3,
      totalBuyUsd: 40_000,
      totalSellUsd: 52_000,
    },
  ],
  balances: [
    {
      address: "So11111111111111111111111111111111111111112",
      name: "Solana",
      symbol: "SOL",
      reviewedSymbol: "SOL",
      decimals: 9,
      coingeckoCoinId: "solana",
      balanceRaw: "200000000000",
      balance: "200.0000",
      priceUsd: 150,
      valueUsd: 30_000,
      change24hPct: 5.2,
      totalReserveUsd: 180_000_000,
    },
  ],
  transfers: [
    {
      txHash: "sigTransfer1234567890",
      direction: "in",
      tokenAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      amountRaw: "5000000000",
      amount: "5000.0000",
      blockNumber: "300100200",
      blockTimestamp: NOW - 600_000,
      fromAddress: COUNTERPARTY,
      toAddress: ADDR,
      name: "USD Coin",
      symbol: "USDC",
      reviewedSymbol: "USDC",
      decimals: 6,
    },
  ],
  nextTransferCursor: null,
  errors: { pnl: null, balances: null, transfers: null },
};

describe("WalletProfilerView", () => {
  it("renders PnL summary, win rate, volume, SPL bag links, and transfers ledger without inline styles", () => {
    const html = markup(
      <WalletProfilerView address={ADDR} initialData={SAMPLE_INTEL} nowMs={NOW} />,
    );
    expect(html).toContain("Smart-Money");
    expect(html).toContain("66.7%");
    expect(html).toContain("4/6 profitable tokens");
    expect(html).toContain("31 swaps observed");
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain('href="/t/USDC"');
    expect(html).toContain(`href="/wallet/${COUNTERPARTY}"`);
    expect(html).toContain("IN");
    expect(html).toContain("10m ago");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders explicit Analyst tier required state cleanly on keyless/demo", () => {
    const html = markup(
      <WalletProfilerView
        address={ADDR}
        initialData={{
          wallet: ADDR,
          observedAt: NOW,
          tierRequired: true,
          summary: {
            totalRealizedPnlUsd: null,
            totalUnrealizedPnlUsd: null,
            totalValueUsd: null,
            winRatePct: null,
            winningTokens: null,
            evaluatedTokens: null,
            totalVolumeUsd: null,
            totalTrades: null,
            totalTokens: null,
          },
          tokenStats: [],
          balances: [],
          transfers: [],
          nextTransferCursor: null,
          errors: {
            pnl: ANALYST_TIER_REQUIRED_COPY,
            balances: ANALYST_TIER_REQUIRED_COPY,
            transfers: ANALYST_TIER_REQUIRED_COPY,
          },
        }}
        nowMs={NOW}
      />,
    );
    expect(html).toContain(ANALYST_TIER_REQUIRED_COPY);
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed on malformed wallet addresses and formats values cleanly", () => {
    const html = markup(<WalletProfilerView address="not-a-valid-wallet" />);
    expect(html).toContain("Invalid wallet address");
    expect(formatDecimalAmount("123.450000")).toBe("123.45");
    expect(formatDecimalAmount(null)).toBe("—");
    expect(formatSignedUsdValue(null)).toBe("—");
  });
});
