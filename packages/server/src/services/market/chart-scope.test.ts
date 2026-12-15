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
import { CHART_SPECS } from "./chart-parse";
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
        solanaTokenOhlcv: async (targetMint, timeframe, aggregate = 1) => {
          tokenOhlcvCalls += 1;
          expect(targetMint).toBe(SOL);
          expect(timeframe).toBe("minute");
          expect(aggregate).toBe(15);
          return {
            ok: true,
            value: {
              mint: targetMint,
              timeframe,
              aggregate,
              candles: [
                {
                  ts: unixMs(1_796_902_200_000),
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
});
