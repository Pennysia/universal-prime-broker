import { mint, unixMs, type Wallet, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createWalletBalancesLoader,
  createWalletPnlLoader,
  createWalletTransfersLoader,
  parseWalletBalances,
  parseWalletPnl,
  parseWalletTransfers,
  WALLET_INTEL_TTL_MS,
  walletBalancesRequest,
  walletPnlRequest,
  walletTransfersRequest,
} from "./wallet-intel";

const ADDR = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const NOW = unixMs(1_797_000_000_000);

const PNL_BODY = {
  data: {
    id: ADDR,
    type: "wallet_pnl",
    attributes: {
      wallet_address: ADDR,
      total_realized_pnl_usd: "4250.5",
      total_unrealized_pnl_usd: "-120.25",
      total_tokens: 3,
      token_stats: [
        {
          network: "solana",
          address: USDC,
          name: "USD Coin",
          symbol: "USDC",
          decimals: 6,
          realized_pnl_usd: "100.5",
          unrealized_pnl_usd: null,
          average_buy_price_usd: "1.0",
          average_sell_price_usd: "1.001",
          total_buy_count: 5,
          total_sell_count: 4,
          total_buy_usd: "10000",
          total_sell_usd: "10100.5",
        },
      ],
    },
  },
};

const BALANCES_BODY = {
  data: {
    id: ADDR,
    type: "wallet_balances",
    attributes: {
      wallet_address: ADDR,
      total_value_usd: "7999.906",
      balances: [
        {
          network: "solana",
          address: USDC,
          name: "USD Coin",
          symbol: "USDC",
          decimals: 6,
          coingecko_coin_id: "usd-coin",
          balance_raw: "7999906000",
          balance: "7999.906",
          price_usd: "1.0",
          value_usd: "7999.906",
          h24_price_change_percentage: "0.01",
          total_reserve_in_usd: "450000000",
        },
      ],
    },
  },
};

const TRANSFERS_BODY = {
  data: [
    {
      id: "sol_300_tx_in",
      type: "transfer",
      attributes: {
        block_number: 300100200,
        tx_hash: "sigTransfer1",
        direction: "in",
        token_address: USDC,
        amount_raw: "500000000",
        amount: "500.0",
        block_timestamp: "2026-12-15T09:00:00Z",
        from_address: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
        to_address: ADDR,
        name: "USD Coin",
        symbol: "USDC",
        decimals: 6,
      },
    },
  ],
  meta: { next_cursor: "cursor-next" },
};

describe("coingecko wallet-intel endpoints", () => {
  it("builds Analyst on-chain URLs for pnl, balances, and solana transfers", () => {
    expect(routeOf("analyst", walletPnlRequest(ADDR))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/wallets/${ADDR}/pnl?networks=solana`,
    );
    expect(routeOf("analyst", walletBalancesRequest(ADDR))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/wallets/${ADDR}/balances?networks=solana`,
    );
    expect(routeOf("analyst", walletTransfersRequest(ADDR))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/wallets/${ADDR}/transfers`,
    );
  });

  it("parses pnl, balances, and transfers strictly with decimal string token amounts", () => {
    const pnl = parseWalletPnl(ADDR, PNL_BODY, NOW);
    expect(pnl?.totalRealizedPnlUsd).toBe(4250.5);
    expect(pnl?.totalUnrealizedPnlUsd).toBe(-120.25);
    expect(pnl?.tokenStats[0]?.totalBuyCount).toBe(5);
    expect(parseWalletPnl(ADDR, {}, NOW)).toBeNull();

    const bal = parseWalletBalances(ADDR, BALANCES_BODY, NOW);
    expect(bal?.totalValueUsd).toBe(7999.906);
    expect(bal?.balances[0]?.balanceRaw).toBe("7999906000");
    expect(bal?.balances[0]?.balance).toBe("7999.906");
    expect(parseWalletBalances(ADDR, {}, NOW)).toBeNull();

    const tx = parseWalletTransfers(ADDR, TRANSFERS_BODY, NOW);
    expect(tx?.nextCursor).toBe("cursor-next");
    expect(tx?.transfers[0]).toMatchObject({
      txHash: "sigTransfer1",
      direction: "in",
      tokenAddress: USDC,
      amountRaw: "500000000",
      amount: "500.0",
      blockNumber: 300100200n,
    });
    expect(parseWalletTransfers(ADDR, {}, NOW)).toBeNull();
  });

  it("caches each wallet loader for 2m and rejects malformed addresses", async () => {
    let pnlCalls = 0;
    let balCalls = 0;
    let txCalls = 0;
    const h = harness("analyst", {
      [routeOf("analyst", walletPnlRequest(ADDR))]: () => {
        pnlCalls += 1;
        return { json: PNL_BODY };
      },
      [routeOf("analyst", walletBalancesRequest(ADDR))]: () => {
        balCalls += 1;
        return { json: BALANCES_BODY };
      },
      [routeOf("analyst", walletTransfersRequest(ADDR))]: () => {
        txCalls += 1;
        return { json: TRANSFERS_BODY };
      },
    });
    const loadPnl = createWalletPnlLoader(h.call, h.clock);
    const loadBal = createWalletBalancesLoader(h.call, h.clock);
    const loadTx = createWalletTransfersLoader(h.call, h.clock);

    expect(await loadPnl("bad" as Wallet)).toEqual({
      ok: false,
      reason: "bad_response",
      retryAt: null,
    });

    await Promise.all([loadPnl(ADDR), loadPnl(ADDR)]);
    await Promise.all([loadBal(ADDR), loadBal(ADDR)]);
    await Promise.all([loadTx(ADDR), loadTx(ADDR)]);
    expect([pnlCalls, balCalls, txCalls]).toEqual([1, 1, 1]);

    h.clock.advance(WALLET_INTEL_TTL_MS);
    await Promise.all([loadPnl(ADDR), loadBal(ADDR), loadTx(ADDR)]);
    expect([pnlCalls, balCalls, txCalls]).toEqual([2, 2, 2]);
    expect(WALLET_INTEL_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
