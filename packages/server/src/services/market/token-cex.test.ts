import type { CoinTickerEntry } from "@upb/coingecko/endpoints/tickers";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  CEX_DEPTH_FRESH_MS,
  createTokenCexDepthRoute,
  matchMajorCex,
  selectMajorCexVenues,
  TOKEN_CEX_DEPTH_ROUTE_PATH,
  type TokenCexDepthResponse,
} from "./token-cex";

const SOL = mint("So11111111111111111111111111111111111111112");
const CUSTOM_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const NOW = unixMs(1_797_000_000_000);

function mkTicker(overrides: Partial<CoinTickerEntry> = {}): CoinTickerEntry {
  return {
    exchangeName: overrides.exchangeName ?? "Binance",
    exchangeId: overrides.exchangeId === undefined ? "binance" : overrides.exchangeId,
    exchangeLogo:
      overrides.exchangeLogo ??
      "https://coin-images.coingecko.com/markets/images/52/small/binance.jpg",
    base: overrides.base ?? "SOL",
    target: overrides.target ?? "USDT",
    pair: overrides.pair ?? `${overrides.base ?? "SOL"}/${overrides.target ?? "USDT"}`,
    lastUsd: overrides.lastUsd === undefined ? 185.2 : overrides.lastUsd,
    volumeUsd: overrides.volumeUsd === undefined ? 450_000_000 : overrides.volumeUsd,
    bidAskSpreadPct: overrides.bidAskSpreadPct === undefined ? 0.011 : overrides.bidAskSpreadPct,
    costToMoveUpUsd:
      overrides.costToMoveUpUsd === undefined ? 12_500_000 : overrides.costToMoveUpUsd,
    costToMoveDownUsd:
      overrides.costToMoveDownUsd === undefined ? 11_800_000 : overrides.costToMoveDownUsd,
    isAnomaly: overrides.isAnomaly ?? false,
    isStale: overrides.isStale ?? false,
    tradeUrl: overrides.tradeUrl ?? "https://www.binance.com/en/trade/SOL_USDT",
    lastTradedAt: overrides.lastTradedAt ?? NOW,
  };
}

describe("matchMajorCex & selectMajorCexVenues", () => {
  it("matches major CEX identifiers (including gdax, okex, bybit_spot) and excludes DEXes/others", () => {
    expect(matchMajorCex({ exchangeId: "binance", exchangeName: "Binance" })?.id).toBe("binance");
    expect(matchMajorCex({ exchangeId: "gdax", exchangeName: "Coinbase Exchange" })?.id).toBe(
      "coinbase",
    );
    expect(matchMajorCex({ exchangeId: "bybit_spot", exchangeName: "Bybit" })?.id).toBe("bybit");
    expect(matchMajorCex({ exchangeId: "okex", exchangeName: "OKX" })?.id).toBe("okx");
    expect(matchMajorCex({ exchangeId: "kraken", exchangeName: "Kraken" })?.id).toBe("kraken");
    expect(matchMajorCex({ exchangeId: "raydium", exchangeName: "Raydium" })).toBeNull();
    expect(
      matchMajorCex({ exchangeId: "binance_futures", exchangeName: "Binance Futures" }),
    ).toBeNull();
  });

  it("deduplicates per major CEX preferring USD pairs, skips stale/anomalous, and aggregates summary", () => {
    const { venues, summary } = selectMajorCexVenues([
      mkTicker({
        exchangeId: "binance",
        exchangeName: "Binance",
        target: "BTC",
        volumeUsd: 900_000_000,
        bidAskSpreadPct: 0.05,
      }),
      mkTicker({
        exchangeId: "binance",
        exchangeName: "Binance",
        target: "USDT",
        volumeUsd: 500_000_000,
        bidAskSpreadPct: 0.012,
        costToMoveUpUsd: 10_000_000,
        costToMoveDownUsd: 9_000_000,
      }),
      mkTicker({
        exchangeId: "gdax",
        exchangeName: "Coinbase Exchange",
        target: "USD",
        volumeUsd: 300_000_000,
        bidAskSpreadPct: 0.008,
        costToMoveUpUsd: 8_000_000,
        costToMoveDownUsd: 7_500_000,
      }),
      mkTicker({
        exchangeId: "okex",
        exchangeName: "OKX",
        target: "USDT",
        volumeUsd: 200_000_000,
        isStale: true,
      }),
      mkTicker({
        exchangeId: "kraken",
        exchangeName: "Kraken",
        target: "USD",
        volumeUsd: 150_000_000,
        isAnomaly: true,
      }),
      mkTicker({
        exchangeId: "orca",
        exchangeName: "Orca",
        target: "USDC",
        volumeUsd: 999_000_000,
      }),
    ]);

    expect(venues).toHaveLength(2);
    expect(venues[0]).toMatchObject({
      exchangeId: "binance",
      exchangeName: "Binance",
      pair: "SOL/USDT",
      bidAskSpreadBps: 1.2,
    });
    expect(venues[1]).toMatchObject({
      exchangeId: "coinbase",
      exchangeName: "Coinbase",
      pair: "SOL/USD",
      bidAskSpreadBps: 0.8,
    });
    expect(summary).toEqual({
      venueCount: 2,
      bestSpreadPct: 0.008,
      bestSpreadVenue: "Coinbase",
      totalDepthUpUsd: 18_000_000,
      totalDepthDownUsd: 16_500_000,
      totalVolumeUsd: 800_000_000,
    });
  });

  it("fails closed with null depth totals when CEX tickers omit costToMove depth", () => {
    const { summary } = selectMajorCexVenues([
      mkTicker({
        exchangeId: "bybit_spot",
        exchangeName: "Bybit",
        costToMoveUpUsd: null,
        costToMoveDownUsd: null,
        bidAskSpreadPct: null,
        volumeUsd: 50_000_000,
      }),
    ]);
    expect(summary.venueCount).toBe(1);
    expect(summary.bestSpreadPct).toBeNull();
    expect(summary.totalDepthUpUsd).toBeNull();
    expect(summary.totalDepthDownUsd).toBeNull();
    expect(summary.totalVolumeUsd).toBe(50_000_000);
  });
});

describe("createTokenCexDepthRoute", () => {
  it("resolves reviewed symbol, mint, and coin slug with SWR caching and public access", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let calls = 0;

    const route = createTokenCexDepthRoute({
      coingecko: {
        coinTickers: async (coinId) => {
          calls += 1;
          return {
            ok: true,
            value: {
              coinId,
              tickers: [mkTicker()],
              observedAt: clock.now(),
            },
          };
        },
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
    });

    expect(route.access).toBe("public");
    expect(route.path).toBe(TOKEN_CEX_DEPTH_ROUTE_PATH);

    const app = routeHarness([route], { clock, log, timers });
    const bySym = await app.fetch("/api/v1/tokens/SOL/cex-depth");
    expect(bySym.status).toBe(200);
    const body = (await bySym.json()) as TokenCexDepthResponse;
    expect(body.coinId).toBe("solana");
    expect(body.mint).toBe(SOL);
    expect(body.venues).toHaveLength(1);
    expect(body.source).toBe("coingecko");
    expect(body.reason).toBeNull();
    expect(calls).toBe(1);

    // Same coinId via mint hits SWR cache.
    clock.advance(CEX_DEPTH_FRESH_MS - 1);
    const byMint = await app.fetch(`/api/v1/tokens/${SOL}/cex-depth`);
    expect(byMint.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("rejects invalid keys with 400 and fails closed on missing coinId or upstream error", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    const route = createTokenCexDepthRoute({
      coingecko: {
        coinTickers: async () => ({ ok: false, reason: "rate_limited", retryAt: null }),
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
      resolveCoingeckoId: async () => null,
    });
    const app = routeHarness([route], { clock, log, timers });

    expect((await app.fetch("/api/v1/tokens/BAD$KEY!/cex-depth")).status).toBe(400);

    const noId = await app.fetch(`/api/v1/tokens/${CUSTOM_MINT}/cex-depth`);
    expect(noId.status).toBe(200);
    expect(noId.headers.get("cache-control")).toBe("no-store");
    expect(((await noId.json()) as TokenCexDepthResponse).reason).toBe("no_coingecko_id");

    const rateLimited = await app.fetch("/api/v1/tokens/solana/cex-depth");
    expect(rateLimited.status).toBe(200);
    expect(rateLimited.headers.get("cache-control")).toBe("no-store");
    const rlBody = (await rateLimited.json()) as TokenCexDepthResponse;
    expect(rlBody.source).toBeNull();
    expect(rlBody.reason).toBe("rate_limited");
    expect(rlBody.venues).toEqual([]);
  });
});
