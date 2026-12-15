import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createTokenOhlcvLoader,
  createTokenTradesLoader,
  parseTokenOhlcv,
  parseTokenTrades,
  TOKEN_MARKET_TTL_MS,
  tokenOhlcvRequest,
  tokenTradesRequest,
} from "./token-market";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOW = unixMs(1_797_000_000_000);

const OHLCV_BODY = {
  data: {
    attributes: {
      ohlcv_list: [
        [1_796_903_940, 150.5, 152, 149.5, 151.25, 42000.5],
        [1_796_903_880, 150, 151, 149, 150.5, 31000],
      ],
    },
  },
  meta: { base: { address: SOL }, quote: { address: USDC } },
};

const TRADES_BODY = {
  data: [
    {
      id: "t1",
      type: "trade",
      attributes: {
        pool_address: POOL,
        pool_dex: "raydium",
        block_number: 301000000,
        tx_hash: "sig123",
        tx_from_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        from_token_address: USDC,
        to_token_address: SOL,
        from_token_amount: "150.0",
        to_token_amount: "1.0",
        block_timestamp: "2026-12-15T12:00:00Z",
        kind: "buy",
        volume_in_usd: "150.0",
        is_anomalous: false,
      },
    },
  ],
};

describe("coingecko token-market endpoints", () => {
  it("builds Analyst on-chain requests for token OHLCV and token trades", () => {
    expect(routeOf("analyst", tokenOhlcvRequest(SOL, "minute", 5))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${SOL}/ohlcv/minute?aggregate=5&currency=usd`,
    );
    expect(routeOf("analyst", tokenOhlcvRequest(SOL, "hour", 1, 168))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${SOL}/ohlcv/hour?aggregate=1&currency=usd&limit=168`,
    );
    expect(routeOf("analyst", tokenTradesRequest(SOL))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${SOL}/trades`,
    );
    expect(() => tokenOhlcvRequest(SOL, "minute", 0)).toThrow(RangeError);
    expect(() => tokenOhlcvRequest(SOL, "hour", 1, 1001)).toThrow(RangeError);
  });

  it("parses token OHLCV with volume sorted oldest-first and rejects base mismatch", () => {
    const parsed = parseTokenOhlcv(SOL, "minute", 1, OHLCV_BODY, NOW);
    expect(parsed?.candles).toEqual([
      {
        ts: unixMs(1_796_903_880_000),
        open: 150,
        high: 151,
        low: 149,
        close: 150.5,
        volume: 31000,
      },
      {
        ts: unixMs(1_796_903_940_000),
        open: 150.5,
        high: 152,
        low: 149.5,
        close: 151.25,
        volume: 42000.5,
      },
    ]);
    expect(parseTokenOhlcv(USDC, "minute", 1, OHLCV_BODY, NOW)).toBeNull();
  });

  it("parses token trades and caches both endpoints for 60s", async () => {
    const parsed = parseTokenTrades(SOL, TRADES_BODY, NOW);
    expect(parsed?.trades[0]).toEqual({
      poolAddress: POOL,
      poolDex: "raydium",
      txHash: "sig123",
      txFromAddress: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
      blockNumber: 301000000n,
      blockTimestamp: unixMs(Date.parse("2026-12-15T12:00:00Z")),
      kind: "buy",
      fromTokenAddress: USDC,
      toTokenAddress: SOL,
      fromTokenAmount: "150.0",
      toTokenAmount: "1.0",
      volumeUsd: 150,
      anomalous: false,
    });
    expect(parseTokenTrades(SOL, {}, NOW)).toBeNull();

    let ohlcvCalls = 0;
    let tradeCalls = 0;
    const h = harness("analyst", {
      [routeOf("analyst", tokenOhlcvRequest(SOL, "hour", 1))]: () => {
        ohlcvCalls += 1;
        return { json: OHLCV_BODY };
      },
      [routeOf("analyst", tokenTradesRequest(SOL))]: () => {
        tradeCalls += 1;
        return { json: TRADES_BODY };
      },
    });
    const loadOhlcv = createTokenOhlcvLoader(h.call, h.clock);
    const loadTrades = createTokenTradesLoader(h.call, h.clock);

    expect((await loadOhlcv(SOL, "hour")).ok).toBe(true);
    expect((await loadOhlcv(SOL, "hour")).ok).toBe(true);
    expect(ohlcvCalls).toBe(1);

    expect((await loadTrades(SOL)).ok).toBe(true);
    expect((await loadTrades(SOL)).ok).toBe(true);
    expect(tradeCalls).toBe(1);

    h.clock.advance(TOKEN_MARKET_TTL_MS);
    expect((await loadOhlcv(SOL, "hour")).ok).toBe(true);
    expect((await loadTrades(SOL)).ok).toBe(true);
    expect(ohlcvCalls).toBe(2);
    expect(tradeCalls).toBe(2);
  });
});
