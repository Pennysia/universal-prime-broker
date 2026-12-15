import type {
  SolanaWalletBalances,
  SolanaWalletPnl,
  SolanaWalletTransfers,
} from "@upb/coingecko/wallet-intel-types";
import { mint, unixMs, wallet } from "@upb/core/model/amount";
import { WSOL_MINT } from "@upb/solana/constants";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { createWalletIntelRoute } from "./wallet-intel";
import { ANALYST_TIER_REQUIRED_REASON, type WalletIntelResponse } from "./wallet-intel-types";

const ADDR = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const COUNTERPARTY = wallet("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const NOW = unixMs(1_797_000_000_000);

const SAMPLE_PNL: SolanaWalletPnl = {
  wallet: ADDR,
  totalRealizedPnlUsd: 4_250.5,
  totalUnrealizedPnlUsd: -120.25,
  totalTokens: 2,
  tokenStats: [
    {
      network: "solana",
      address: WSOL_MINT,
      name: "Solana",
      symbol: "SOL",
      decimals: 9,
      realizedPnlUsd: 5_000,
      unrealizedPnlUsd: -120.25,
      avgBuyPriceUsd: 120,
      avgSellPriceUsd: 145,
      totalBuyCount: 4,
      totalSellCount: 2,
      totalBuyUsd: 12_000,
      totalSellUsd: 17_000,
    },
    {
      network: "solana",
      address: USDC,
      name: "USD Coin",
      symbol: "USDC",
      decimals: 6,
      realizedPnlUsd: -749.5,
      unrealizedPnlUsd: 0,
      avgBuyPriceUsd: 1,
      avgSellPriceUsd: 0.99,
      totalBuyCount: 1,
      totalSellCount: 1,
      totalBuyUsd: 1_000,
      totalSellUsd: 250.5,
    },
  ],
  observedAt: NOW,
};

const SAMPLE_BALANCES: SolanaWalletBalances = {
  wallet: ADDR,
  totalValueUsd: 9_450.25,
  balances: [
    {
      network: "solana",
      address: WSOL_MINT,
      name: "Solana",
      symbol: "SOL",
      decimals: 9,
      coingeckoCoinId: "solana",
      balanceRaw: "50000000000",
      balance: "50",
      priceUsd: 150,
      valueUsd: 7_500,
      change24hPct: 4.2,
      totalReserveUsd: 120_000_000,
    },
  ],
  observedAt: NOW,
};

const SAMPLE_TRANSFERS: SolanaWalletTransfers = {
  wallet: ADDR,
  transfers: [
    {
      txHash: "sigTransfer1",
      direction: "in",
      tokenAddress: USDC,
      amountRaw: "500000000",
      amount: "500.0",
      blockNumber: 300_100_200n,
      blockTimestamp: unixMs(NOW - 300_000),
      fromAddress: COUNTERPARTY,
      toAddress: ADDR,
      name: "USD Coin",
      symbol: "USDC",
      decimals: 6,
    },
  ],
  nextCursor: "next-1",
  observedAt: NOW,
};

describe("GET /api/v1/wallets/:addr/intel", () => {
  it("rejects malformed Solana addresses with 400 and declares access: public", async () => {
    const clock = fixedClock(NOW);
    const route = createWalletIntelRoute({ clock });
    expect(route.access).toBe("public");
    const app = routeHarness([route], { clock, log: captureLog(), timers: fakeTimers(clock) });

    const res = await app.fetch("/api/v1/wallets/not-a-solana-address/intel");
    expect(res.status).toBe(400);
  });

  it("merges pnl, balances, and transfers in parallel with 2m memory SWR caching", async () => {
    const clock = fixedClock(NOW);
    const log = captureLog();
    const timers = fakeTimers(clock);
    const cache = createCacheFactory({ clock, log, timers });
    let pnlCalls = 0;
    let balCalls = 0;
    let txCalls = 0;

    const route = createWalletIntelRoute({
      clock,
      cache,
      coingecko: {
        solanaWalletPnl: async () => {
          pnlCalls += 1;
          return { ok: true, value: SAMPLE_PNL };
        },
        solanaWalletBalances: async () => {
          balCalls += 1;
          return { ok: true, value: SAMPLE_BALANCES };
        },
        solanaWalletTransfers: async () => {
          txCalls += 1;
          return { ok: true, value: SAMPLE_TRANSFERS };
        },
      },
    });
    const app = routeHarness([route], { clock, log, timers });

    const first = await app.fetch(`/api/v1/wallets/${ADDR}/intel`);
    expect(first.status).toBe(200);
    const body = (await first.json()) as WalletIntelResponse;
    expect(body.tierRequired).toBe(false);
    expect(body.summary.totalRealizedPnlUsd).toBe(4_250.5);
    expect(body.summary.totalUnrealizedPnlUsd).toBe(-120.25);
    expect(body.summary.totalValueUsd).toBe(9_450.25);
    expect(body.summary.winRatePct).toBe(50);
    expect(body.summary.totalVolumeUsd).toBe(30_250.5);
    expect(body.summary.totalTrades).toBe(8);
    expect(body.balances[0]?.balanceRaw).toBe("50000000000");
    expect(body.balances[0]?.reviewedSymbol).toBe("SOL");
    expect(body.transfers[0]?.blockNumber).toBe("300100200");
    expect(body.transfers[0]?.amount).toBe("500.0");
    expect(body.errors).toEqual({ pnl: null, balances: null, transfers: null });

    // Second hit inside 2m window is served from SWR cache.
    const second = await app.fetch(`/api/v1/wallets/${ADDR}/intel`);
    expect(second.status).toBe(200);
    expect([pnlCalls, balCalls, txCalls]).toEqual([1, 1, 1]);
  });

  it("degrades cleanly with explicit Analyst tier reason on keyless/demo plan_error", async () => {
    const clock = fixedClock(NOW);
    const log = captureLog();
    const timers = fakeTimers(clock);
    const cache = createCacheFactory({ clock, log, timers });
    const route = createWalletIntelRoute({
      clock,
      cache,
      coingecko: {
        solanaWalletPnl: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
        solanaWalletBalances: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
        solanaWalletTransfers: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
      },
    });
    const app = routeHarness([route], { clock, log, timers });

    const res = await app.fetch(`/api/v1/wallets/${ADDR}/intel`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as WalletIntelResponse;
    expect(body.tierRequired).toBe(true);
    expect(body.summary.totalRealizedPnlUsd).toBeNull();
    expect(body.summary.winRatePct).toBeNull();
    expect(body.errors).toEqual({
      pnl: ANALYST_TIER_REQUIRED_REASON,
      balances: ANALYST_TIER_REQUIRED_REASON,
      transfers: ANALYST_TIER_REQUIRED_REASON,
    });
  });

  it("preserves partial success with fail-closed section errors", async () => {
    const clock = fixedClock(NOW);
    const route = createWalletIntelRoute({
      clock,
      coingecko: {
        solanaWalletPnl: async () => ({ ok: false, reason: "rate_limited", retryAt: null }),
        solanaWalletBalances: async () => ({ ok: true, value: SAMPLE_BALANCES }),
        solanaWalletTransfers: async () => ({ ok: false, reason: "unreachable", retryAt: null }),
      },
    });
    const app = routeHarness([route], { clock, log: captureLog(), timers: fakeTimers(clock) });

    const res = await app.fetch(`/api/v1/wallets/${ADDR}/intel`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as WalletIntelResponse;
    expect(body.tierRequired).toBe(false);
    expect(body.summary.totalRealizedPnlUsd).toBeNull();
    expect(body.summary.totalValueUsd).toBe(9_450.25);
    expect(body.balances).toHaveLength(1);
    expect(body.errors).toEqual({
      pnl: "rate_limited",
      balances: null,
      transfers: "unreachable",
    });
  });
});
