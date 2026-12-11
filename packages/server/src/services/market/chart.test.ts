import type { CoinGecko, PoolInfo } from "@upb/coingecko/types";
import { mint } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import { createChartLoader } from "./chart";
import { CHART_SPECS, parseOhlcvCandles } from "./chart-parse";
import { GECKOTERMINAL_BASE_URL } from "./http";

const SOL = mint("So11111111111111111111111111111111111111112");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const CUSTOM_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const DISCOVERED_POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const OTHER_POOL = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

function ohlcvPayload(baseMint: string, rows: unknown[]) {
  return {
    data: {
      id: "ohlcv",
      type: "ohlcv_request_response",
      attributes: { ohlcv_list: rows },
    },
    meta: {
      base: { address: baseMint },
      quote: { address: USDC },
    },
  };
}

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

describe("parseOhlcvCandles", () => {
  it("parses and sorts OHLCV rows oldest first with optional volume", () => {
    const body = ohlcvPayload(SOL, [
      [1796903940, 151.0, 152.5, 150.5, 152.0, 4200.5],
      [1796903880, 150.0, 151.5, 149.8, 151.0],
    ]);
    expect(parseOhlcvCandles(body, SOL)).toEqual([
      { t: 1796903880_000, o: 150.0, h: 151.5, l: 149.8, c: 151.0, v: null },
      { t: 1796903940_000, o: 151.0, h: 152.5, l: 150.5, c: 152.0, v: 4200.5 },
    ]);
  });

  it("refuses inverted base mint, duplicate timestamps, or invalid rows (fail closed)", () => {
    expect(parseOhlcvCandles(ohlcvPayload(USDC, [[1796903940, 1, 2, 1, 1.5, 10]]), SOL)).toBeNull();
    expect(
      parseOhlcvCandles(
        ohlcvPayload(SOL, [
          [1796903940, 150, 152, 149, 151, 10],
          [1796903940, 151, 153, 150, 152, 12],
        ]),
        SOL,
      ),
    ).toBeNull();
    expect(
      parseOhlcvCandles(ohlcvPayload(SOL, [[1796903940, 150, 148, 152, 151, 10]]), SOL),
    ).toBeNull();
    expect(parseOhlcvCandles(ohlcvPayload(SOL, [[1796903940, -1, 2, 1, 1.5, 10]]), SOL)).toBeNull();
    expect(parseOhlcvCandles({ data: {} }, SOL)).toBeNull();
  });
});

describe("createChartLoader", () => {
  it("loads pinned reviewed token charts across timeframes and caches with SWR", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let count = 0;
    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1H", SOL)]: () => {
        count += 1;
        return {
          json: ohlcvPayload(SOL, [[1796903940, 150, 152 + count, 149, 151 + count, 500]]),
        };
      },
      [ohlcvUrl(SOL_POOL, "1Y", SOL)]: {
        json: ohlcvPayload(SOL, [[1796860800, 100, 160, 95, 155, 900000]]),
      },
    });
    const loader = createChartLoader({
      coingecko: unwiredCoinGecko(clock),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const first = await loader.load(SOL, "1H");
    expect(first.source).toBe("geckoterminal");
    expect(first.poolAddress).toBe(SOL_POOL);
    expect(first.reason).toBeNull();
    expect(first.candles).toEqual([{ t: 1796903940_000, o: 150, h: 153, l: 149, c: 152, v: 500 }]);
    expect(count).toBe(1);

    // Fresh cache hit does not hit network.
    clock.advance(CHART_SPECS["1H"].freshMs - 1);
    const second = await loader.load(SOL, "1H");
    expect(second.candles[0]?.c).toBe(152);
    expect(count).toBe(1);

    // Different range uses its own timeframe and cache.
    const yearly = await loader.load(SOL, "1Y");
    expect(yearly.range).toBe("1Y");
    expect(yearly.candles).toHaveLength(1);
    expect(yearly.candles[0]?.c).toBe(155);
  });

  it("discovers highest-reserve pool via coingecko.tokenPools for unpinned mints", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const pools: PoolInfo[] = [
      { address: OTHER_POOL, dex: "orca", base: CUSTOM_MINT, quote: USDC, reserveUsd: "10000" },
      {
        address: DISCOVERED_POOL,
        dex: "raydium",
        base: CUSTOM_MINT,
        quote: USDC,
        reserveUsd: "500000.25",
      },
    ];
    const coingecko: Pick<CoinGecko, "plan" | "tokenPools"> = {
      ...unwiredCoinGecko(clock),
      tokenPools: async () => ({ ok: true, value: pools }),
    };
    const fx = fixtureFetch({
      [ohlcvUrl(DISCOVERED_POOL, "1D", CUSTOM_MINT)]: {
        json: ohlcvPayload(CUSTOM_MINT, [[1796903100, 1.2, 1.3, 1.1, 1.25, 25000]]),
      },
    });
    const loader = createChartLoader({
      coingecko,
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const result = await loader.load(CUSTOM_MINT, "1D");
    expect(result.poolAddress).toBe(DISCOVERED_POOL);
    expect(result.source).toBe("geckoterminal");
    expect(result.candles).toHaveLength(1);
  });

  it("fails closed with empty candles and reason when upstream fails or no pool exists", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let fail = true;
    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1W", SOL)]: () =>
        fail
          ? { status: 503, body: "unavailable" }
          : { json: ohlcvPayload(SOL, [[1796900400, 140, 145, 139, 144, 1200]]) },
    });
    const coingecko: Pick<CoinGecko, "plan" | "tokenPools"> = {
      ...unwiredCoinGecko(clock),
      tokenPools: async () => ({ ok: true, value: [] }),
    };
    const loader = createChartLoader({
      coingecko,
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const noPool = await loader.load(CUSTOM_MINT, "1H");
    expect(noPool.source).toBeNull();
    expect(noPool.candles).toEqual([]);
    expect(noPool.reason).toBe("no_pool");

    const degraded = await loader.load(SOL, "1W");
    expect(degraded.source).toBeNull();
    expect(degraded.observedAt).toBeNull();
    expect(degraded.candles).toEqual([]);
    expect(degraded.reason).toBe("http_error");

    // Failures are never cached; next request recovers.
    fail = false;
    const recovered = await loader.load(SOL, "1W");
    expect(recovered.source).toBe("geckoterminal");
    expect(recovered.candles).toHaveLength(1);
  });

  it("evicts expired entries past freshMs + staleMs (<= 24 h)", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let fail = false;
    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1H", SOL)]: () =>
        fail
          ? { status: 429, body: "rate limited" }
          : { json: ohlcvPayload(SOL, [[1796903940, 150, 152, 149, 151, 100]]) },
    });
    const loader = createChartLoader({
      coingecko: unwiredCoinGecko(clock),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const initial = await loader.load(SOL, "1H");
    expect(initial.source).toBe("geckoterminal");

    fail = true;
    // Past freshMs + staleMs: stale entry is evicted, fails closed instead of serving expired data.
    clock.advance(CHART_SPECS["1H"].freshMs + CHART_SPECS["1H"].staleMs);
    const expired = await loader.load(SOL, "1H");
    expect(expired.source).toBeNull();
    expect(expired.candles).toEqual([]);
    expect(expired.reason).toBe("rate_limited");
  });

  it("uses resolved CoinGecko plan base URL and auth header when configured", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const spec = CHART_SPECS["1H"];
    const params = new URLSearchParams({
      aggregate: String(spec.aggregate),
      limit: String(spec.limit),
      currency: "usd",
      token: SOL,
    });
    const keyedUrl = `GET https://api.coingecko.com/api/v3/onchain/networks/solana/pools/${SOL_POOL}/ohlcv/${spec.timeframe}?${params.toString()}`;
    let seenKey: string | null = null;
    const fx = fixtureFetch({
      [keyedUrl]: (req) => {
        seenKey = req.headers.get("x-cg-demo-api-key");
        return { json: ohlcvPayload(SOL, [[1796903940, 150, 152, 149, 151, 400]]) };
      },
    });
    const coingecko: Pick<CoinGecko, "plan" | "tokenPools"> = {
      ...unwiredCoinGecko(clock),
      plan: () => ({
        state: "resolved",
        resolvedAt: clock.now(),
        profile: {
          id: "demo",
          baseUrls: {
            coins: "https://api.coingecko.com/api/v3",
            onchain: "https://api.coingecko.com/api/v3",
          },
          onchainPrefix: "/onchain",
          keyHeader: "x-cg-demo-api-key",
          budget: { perMinute: 30, perDay: 10_000 },
          maxAddressesPerPriceCall: 30,
          reportMethods: [],
          secondCandles: false,
          report: { maxSwaps: 100, days: 30 },
          badge: "Demo",
        },
      }),
    };
    const fakeKey = { reveal: () => "demo-test-token", toString: () => "***", toJSON: () => "***" };
    const loader = createChartLoader({
      coingecko,
      coingeckoKey: fakeKey,
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const result = await loader.load(SOL, "1H");
    expect(result.source).toBe("geckoterminal");
    expect(seenKey).toBe("demo-test-token");
  });

  it("supports ALL range, ?metric=mcap marketCapSeries, and 1Y/ALL CoinGecko history fallback without wasting quota", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let mcCalls = 0;

    const fx = fixtureFetch({
      [ohlcvUrl(SOL_POOL, "1H", SOL)]: {
        json: ohlcvPayload(SOL, [[1796903940, 150, 152, 149, 151, 500]]),
      },
      [ohlcvUrl(SOL_POOL, "ALL", SOL)]: {
        // Short pool history (1 candle) triggers CoinGecko history prefix on ALL
        json: ohlcvPayload(SOL, [[1796860800, 150, 155, 148, 152, 900000]]),
      },
    });

    const coingecko = {
      ...unwiredCoinGecko(clock),
      marketChart: async (id: string, days: "1" | "7" | "30" | "365" | "max") => {
        mcCalls += 1;
        return {
          ok: true as const,
          value: {
            id,
            days,
            prices: [
              { t: 1700000000_000, v: 42 },
              { t: 1750000000_000, v: 110 },
              { t: 1796860800_000, v: 152 },
            ],
            marketCaps: [
              { t: 1700000000_000, v: 18_000_000_000 },
              { t: 1796860800_000, v: 72_000_000_000 },
            ],
            observedAt: clock.now(),
          },
        };
      },
    };

    const loader = createChartLoader({
      coingecko,
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    // Normal 1H request does NOT call marketChart.
    const hourly = await loader.load(SOL, "1H");
    expect(hourly.source).toBe("geckoterminal");
    expect(hourly.marketCapSeries).toBeUndefined();
    expect(mcCalls).toBe(0);

    // ALL extends short pool history backwards with real CoinGecko observations.
    const allPrice = await loader.load(SOL, "ALL");
    expect(allPrice.range).toBe("ALL");
    expect(allPrice.candles).toHaveLength(3);
    expect(allPrice.candles[0]?.c).toBe(42);
    expect(allPrice.candles[2]?.c).toBe(152);
    expect(allPrice.marketCapSeries).toBeUndefined();
    expect(mcCalls).toBe(1);

    // Explicit ?metric=mcap includes marketCapSeries.
    const allMcap = await loader.load(SOL, "ALL", { metric: "mcap" });
    expect(allMcap.marketCapSeries).toEqual([
      { t: 1700000000_000, v: 18_000_000_000 },
      { t: 1796860800_000, v: 72_000_000_000 },
    ]);
    expect(mcCalls).toBe(2);
  });
});
