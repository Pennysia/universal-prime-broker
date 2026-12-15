import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  COIN_TICKERS_TTL_MS,
  coinTickersRequest,
  createCoinTickersLoader,
  parseCoinTickers,
} from "./tickers";

const NOW = unixMs(1_797_000_000_000);

const CONSTRUCTED = {
  name: "Solana",
  tickers: [
    {
      base: "SOL",
      target: "USDT",
      market: {
        name: "Binance",
        identifier: "binance",
        logo: "https://coin-images.coingecko.com/markets/images/52/small/binance.jpg",
      },
      bid_ask_spread_percentage: 0.012,
      cost_to_move_up_usd: 4_500_000,
      cost_to_move_down_usd: 3_800_000,
      converted_last: { usd: 151.2 },
      converted_volume: { usd: 420_000_000 },
      trust_score: "green",
      is_anomaly: false,
      is_stale: false,
      trade_url: "https://www.binance.com/en/trade/SOL_USDT",
      last_traded_at: "2026-12-15T11:59:00Z",
    },
    {
      base: "SOL",
      target: "USDC",
      market: {
        name: "Coinbase Exchange",
        identifier: "gdax",
        logo: "https://evil.example/logo.png",
      },
      bid_ask_spread_percentage: 0.02,
      cost_to_move_up_usd: 2_100_000,
      cost_to_move_down_usd: 1_900_000,
      converted_last: { usd: 151.18 },
      converted_volume: { usd: 510_000_000 },
      is_anomaly: false,
      is_stale: false,
      trade_url: "http://insecure.example",
      last_traded_at: "2026-12-15T11:58:00Z",
    },
  ],
};

describe("coingecko tickers endpoint", () => {
  it("requests include_exchange_logo=true and depth=true", () => {
    expect(routeOf("demo", coinTickersRequest("solana"))).toBe(
      "GET https://api.coingecko.com/api/v3/coins/solana/tickers?include_exchange_logo=true&depth=true",
    );
    expect(routeOf("analyst", coinTickersRequest("solana"))).toBe(
      "GET https://pro-api.coingecko.com/api/v3/coins/solana/tickers?include_exchange_logo=true&depth=true",
    );
  });

  it("parses depth, spread, converted USD, ignores trust_score, sorts by volume, and validates URLs", () => {
    const parsed = parseCoinTickers("solana", CONSTRUCTED, NOW);
    expect(parsed?.tickers).toHaveLength(2);
    expect(parsed?.tickers[0]).toEqual({
      exchangeName: "Coinbase Exchange",
      exchangeId: "gdax",
      exchangeLogo: null,
      base: "SOL",
      target: "USDC",
      pair: "SOL/USDC",
      lastUsd: 151.18,
      volumeUsd: 510_000_000,
      bidAskSpreadPct: 0.02,
      costToMoveUpUsd: 2_100_000,
      costToMoveDownUsd: 1_900_000,
      isAnomaly: false,
      isStale: false,
      tradeUrl: null,
      lastTradedAt: unixMs(Date.parse("2026-12-15T11:58:00Z")),
    });
    expect(parsed?.tickers[1]?.exchangeLogo).toBe(
      "https://coin-images.coingecko.com/markets/images/52/small/binance.jpg",
    );
    expect("trust_score" in (parsed?.tickers[1] ?? {})).toBe(false);
    expect(parseCoinTickers("solana", {}, NOW)).toBeNull();
  });

  it("caches per coinId for 3m and rejects invalid ids", async () => {
    let calls = 0;
    const h = harness("demo", {
      [routeOf("demo", coinTickersRequest("solana"))]: () => {
        calls += 1;
        return { json: CONSTRUCTED };
      },
    });
    const load = createCoinTickersLoader(h.call, h.clock);

    expect(await load("../bad")).toEqual({ ok: false, reason: "not_found", retryAt: null });
    expect(calls).toBe(0);

    const [a, b] = await Promise.all([load("solana"), load("solana")]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);

    h.clock.advance(COIN_TICKERS_TTL_MS - 1);
    expect((await load("solana")).ok).toBe(true);
    expect(calls).toBe(1);

    h.clock.advance(2);
    expect((await load("solana")).ok).toBe(true);
    expect(calls).toBe(2);
    expect(COIN_TICKERS_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
