import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import { createChartLoader, parseChartScope } from "./chart";
import { buildChartOverlays, CHART_SPECS } from "./chart-parse";
import { GECKOTERMINAL_BASE_URL } from "./http";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const NOW = unixMs(1_796_904_000_000);

function ohlcvUrl(pool: string, range: keyof typeof CHART_SPECS, targetMint: string): string {
  const spec = CHART_SPECS[range];
  const params = new URLSearchParams({
    aggregate: String(spec.aggregate),
    limit: String(spec.limit),
    currency: "usd",
    token: targetMint,
  });
  return `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${pool}/ohlcv/${spec.timeframe}?${params.toString()}`;
}

describe("parseChartScope", () => {
  it("defaults omitted/empty to pool, accepts all-pools, and rejects invalid scopes", () => {
    expect(parseChartScope(undefined)).toBe("pool");
    expect(parseChartScope("")).toBe("pool");
    expect(parseChartScope("pool")).toBe("pool");
    expect(parseChartScope("all-pools")).toBe("all-pools");
    expect(parseChartScope("global")).toBeNull();
  });
});

describe("createChartLoader scope=all-pools", () => {
  it("routes all-pools OHLCV through coingecko.solanaTokenOhlcv with separate cache key", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let tokenOhlcvCalls = 0;

    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1D", SOL)]: {
        json: {
          data: { attributes: { ohlcv_list: [[1_796_903_100, 149, 151, 148, 150, 2000]] } },
          meta: { base: { address: SOL }, quote: { address: USDC } },
        },
      },
    });

    const loader = createChartLoader({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenOhlcv: async (targetMint, timeframe, aggregate = 1, _priority, limit) => {
          tokenOhlcvCalls += 1;
          expect(targetMint).toBe(SOL);
          expect(timeframe).toBe("minute");
          expect(aggregate).toBe(15);
          expect(limit).toBe(CHART_SPECS["1D"].limit);
          return {
            ok: true,
            value: {
              mint: targetMint,
              timeframe,
              aggregate,
              candles: [
                {
                  ts: unixMs(1_796_823_900_000),
                  open: 150,
                  high: 153,
                  low: 149,
                  close: 152,
                  volume: 120_000,
                },
                {
                  ts: unixMs(1_796_903_100_000),
                  open: 152,
                  high: 155,
                  low: 151,
                  close: 154,
                  volume: 180_000,
                },
              ],
              observedAt: clock.now(),
            },
          };
        },
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const allPools = await loader.load(SOL, "1D", { scope: "all-pools" });
    expect(allPools.scope).toBe("all-pools");
    expect(allPools.requestedScope).toBe("all-pools");
    expect(allPools.scopeFallbackReason).toBeNull();
    expect(allPools.poolAddress).toBeNull();
    expect(allPools.candles).toHaveLength(2);
    expect(allPools.candles[1]?.v).toBe(180_000);
    expect(tokenOhlcvCalls).toBe(1);
    expect(fx.calls).toHaveLength(0);

    // Single-pool request does not collide with all-pools cache entry.
    const singlePool = await loader.load(SOL, "1D", { scope: "pool" });
    expect(singlePool.scope).toBe("pool");
    expect(singlePool.poolAddress).toBe(SOL_POOL);
    expect(singlePool.candles).toHaveLength(1);
    expect(fx.calls).toHaveLength(1);
  });

  it("falls back cleanly to single-pool OHLCV with explicit scopeFallbackReason on Demo/Keyless plan_error", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1H", SOL)]: {
        json: {
          data: { attributes: { ohlcv_list: [[1_796_903_940, 150, 152, 149, 151, 500]] } },
          meta: { base: { address: SOL }, quote: { address: USDC } },
        },
      },
    });

    const loader = createChartLoader({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenOhlcv: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const res = await loader.load(SOL, "1H", { scope: "all-pools" });
    expect(res.source).toBe("geckoterminal");
    expect(res.scope).toBe("pool");
    expect(res.requestedScope).toBe("all-pools");
    expect(res.scopeFallbackReason).toBe("plan_error");
    expect(res.poolAddress).toBe(SOL_POOL);
    expect(res.candles).toHaveLength(1);
  });

  it("upgrades truncated all-pools history to full-span pool OHLCV and falls back to CoinGecko volume when DEX span is too short", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const weekAgoSec = Math.floor((NOW - 7 * 86_400_000) / 1000);
    const nowSec = Math.floor(NOW / 1000);

    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1W", SOL)]: {
        json: {
          data: {
            attributes: {
              ohlcv_list: [
                [weekAgoSec, 140, 145, 139, 144, 900_000],
                [nowSec - 3600, 150, 152, 149, 151, 1_100_000],
              ],
            },
          },
          meta: { base: { address: SOL }, quote: { address: USDC } },
        },
      },
    });

    const loader = createChartLoader({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenOhlcv: async (targetMint, timeframe, aggregate = 1) => ({
          ok: true,
          value: {
            mint: targetMint,
            timeframe,
            aggregate,
            // Only 12 hours of 1W history -> triggers pool fallback with full 7-day coverage.
            candles: [
              {
                ts: unixMs(NOW - 12 * 3_600_000),
                open: 150,
                high: 151,
                low: 149,
                close: 150.5,
                volume: 500_000,
              },
              {
                ts: unixMs(NOW - 3_600_000),
                open: 150.5,
                high: 152,
                low: 150,
                close: 151,
                volume: 600_000,
              },
            ],
            observedAt: clock.now(),
          },
        }),
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const upgraded = await loader.load(SOL, "1W", { scope: "all-pools" });
    expect(upgraded.scope).toBe("pool");
    expect(upgraded.scopeFallbackReason).toBe("partial_history");
    expect(upgraded.poolAddress).toBe(SOL_POOL);
    expect(upgraded.candles[0]?.t).toBe(weekAgoSec * 1000);

    // When DEX candles still cover <65% of the plotted priceSeries span, overlays use CoinGecko volume.
    const shortCandles = [
      { t: NOW - 12 * 3_600_000, o: 150, h: 151, l: 149, c: 150.5, v: 500_000 },
      { t: NOW - 3_600_000, o: 150.5, h: 152, l: 150, c: 151, v: 600_000 },
    ];
    const fullPrices = [
      { t: NOW - 30 * 86_400_000, p: 130 },
      { t: NOW, p: 151 },
    ];
    const overlays = buildChartOverlays(
      "1M",
      shortCandles,
      {
        id: "solana",
        days: "30",
        prices: fullPrices.map((p) => ({ t: p.t, v: p.p })),
        marketCaps: [],
        totalVolumes: [
          { t: NOW - 30 * 86_400_000, v: 2_000_000_000 },
          { t: NOW - 15 * 86_400_000, v: 2_400_000_000 },
          { t: NOW, v: 2_900_000_000 },
        ],
        observedAt: NOW,
      },
      fullPrices,
    );
    expect(overlays.volumeSource).toBe("coingecko");
    expect(overlays.volume).toHaveLength(3);

    // Stale 1H DEX candles outside the visible 1H CoinGecko price window also fall back to CoinGecko volume.
    const stale1hCandles = [
      { t: NOW - 4 * 3_600_000, o: 1, h: 1.1, l: 0.9, c: 1.05, v: 50_000 },
      { t: NOW - 2 * 3_600_000, o: 1.05, h: 1.15, l: 1, c: 1.1, v: 60_000 },
    ];
    const fresh1hPrices = [
      { t: NOW - 3_600_000, p: 1.1 },
      { t: NOW, p: 1.12 },
    ];
    const staleOverlays = buildChartOverlays(
      "1H",
      stale1hCandles,
      {
        id: "jupiter-exchange-solana",
        days: "1",
        prices: fresh1hPrices.map((p) => ({ t: p.t, v: p.p })),
        marketCaps: [],
        totalVolumes: [
          { t: NOW - 3_600_000, v: 12_000_000 },
          { t: NOW - 1_800_000, v: 12_500_000 },
          { t: NOW, v: 13_000_000 },
        ],
        observedAt: NOW,
      },
      fresh1hPrices,
    );
    expect(staleOverlays.volumeSource).toBe("coingecko");
    expect(staleOverlays.volume).toHaveLength(3);
  });

  it("upgrades sparse 1H all-pools candles to denser primary-pool candles", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const nowSec = Math.floor(NOW / 1000);
    const poolRows = Array.from({ length: 45 }, (_, i) => [
      nowSec - (45 - i) * 60,
      150,
      151,
      149,
      150.5,
      50_000,
    ]);
    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1H", SOL)]: {
        json: {
          data: { attributes: { ohlcv_list: poolRows } },
          meta: { base: { address: SOL }, quote: { address: USDC } },
        },
      },
    });
    const loader = createChartLoader({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenOhlcv: async (targetMint, timeframe, aggregate = 1) => ({
          ok: true,
          value: {
            mint: targetMint,
            timeframe,
            aggregate,
            // Only 5 candles in the trailing 1H (sparse secondary pool) -> falls back to dense primary pool.
            candles: [0, 1, 2, 3, 4].map((i) => ({
              ts: unixMs(NOW - (50 - i * 10) * 60_000),
              open: 150,
              high: 151,
              low: 149,
              close: 150,
              volume: 200,
            })),
            observedAt: clock.now(),
          },
        }),
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const res = await loader.load(SOL, "1H", { scope: "all-pools" });
    expect(res.scope).toBe("pool");
    expect(res.scopeFallbackReason).toBe("partial_history");
    expect(res.candles).toHaveLength(45);
  });
});
