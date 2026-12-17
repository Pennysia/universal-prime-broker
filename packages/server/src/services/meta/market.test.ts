import type { CoinMarketItem, MarketsLoader } from "@upb/coingecko/endpoints/markets";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { decode } from "@upb/core/contract/codec";
import { MarketSnapshotSchema } from "@upb/core/contract/market";
import { unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import {
  createJupiterStatsLoader,
  type JupiterStatsLoader,
  parseJupiterTokenStats,
} from "./jupiter-stats";
import { MARKET_FRESH_MS, marketRoute } from "./market";

const SOL_ITEM: CoinMarketItem = {
  id: "solana",
  priceUsd: 152.4,
  change1hPct: 0.45,
  change24hPct: -2.1,
  change7dPct: 8.75,
  marketCapUsd: 72_000_000_000,
  volume24hUsd: 3_400_000_000,
  high24hUsd: 158.0,
  low24hUsd: 149.2,
  sparkline7d: [140.1, 145.2, 152.4],
  observedAt: unixMs(Date.UTC(2026, 11, 11, 12, 0)),
};

function setup(coinMarkets?: MarketsLoader, loadJupiterStats?: JupiterStatsLoader) {
  const clock = fixedClock();
  const log = captureLog();
  const timers = fakeTimers(clock);
  const cache = createCacheFactory({ clock, log, timers });
  const coingecko: CoinGecko & Partial<CoinGeckoExtras> = {
    ...unwiredCoinGecko(clock),
    ...(coinMarkets === undefined ? {} : { coinMarkets }),
  };
  const route = marketRoute({
    coingecko,
    cache,
    clock,
    tokens: REVIEWED_TOKENS,
    ...(loadJupiterStats === undefined ? {} : { loadJupiterStats }),
  });
  const app = routeHarness([route], { clock, log, timers });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { app, clock, log, timers, flush };
}

describe("GET /api/v1/market", () => {
  it("returns reviewed token market data from CoinGecko and sets public SWR cache headers", async () => {
    const requestedIds: string[][] = [];
    const { app } = setup(async (ids) => {
      requestedIds.push([...ids]);
      return { ok: true, value: new Map([["solana", SOL_ITEM]]) };
    });

    const response = await app.fetch("/api/v1/market");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=30, stale-while-revalidate=120",
    );
    const decoded = decode(MarketSnapshotSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    expect(decoded.value.source).toBe("coingecko");
    expect(decoded.value.tokens).toHaveLength(REVIEWED_TOKENS.length);
    expect(requestedIds[0]).toEqual(
      REVIEWED_TOKENS.map((t) => t.coingeckoId).filter((id): id is string => id !== null),
    );

    const sol = decoded.value.tokens[0];
    expect(sol).toEqual({
      mint: REVIEWED_TOKENS[0]?.mint,
      priceUsd: 152.4,
      change1hPct: 0.45,
      change24hPct: -2.1,
      change7dPct: 8.75,
      marketCapUsd: 72_000_000_000,
      volume24hUsd: 3_400_000_000,
      high24hUsd: 158.0,
      low24hUsd: 149.2,
      holders: null,
      liquidityUsd: null,
      buySharePct: null,
      buyVolume24hUsd: null,
      sellVolume24hUsd: null,
      volumeChange24hPct: null,
      sparkline7d: [140.1, 145.2, 152.4],
      observedAt: SOL_ITEM.observedAt,
    });
    // Missing token stays null, never 0.
    const usdc = decoded.value.tokens[1];
    expect(usdc?.priceUsd).toBeNull();
    expect(usdc?.change24hPct).toBeNull();
    expect(usdc?.sparkline7d).toBeNull();
  });

  it("serves fresh hits from SWR cache and preserves stale data when background refresh fails", async () => {
    let calls = 0;
    let fail = false;
    const { app, clock, flush } = setup(async () => {
      calls += 1;
      if (fail) return { ok: false, reason: "rate_limited", retryAt: null };
      return { ok: true, value: new Map([["solana", { ...SOL_ITEM, priceUsd: 150 + calls }]]) };
    });

    const first = decode(MarketSnapshotSchema, await (await app.fetch("/api/v1/market")).text());
    expect(first.ok && first.value.tokens[0]?.priceUsd).toBe(151);
    expect(calls).toBe(1);

    clock.advance(MARKET_FRESH_MS - 1);
    const second = decode(MarketSnapshotSchema, await (await app.fetch("/api/v1/market")).text());
    expect(second.ok && second.value.tokens[0]?.priceUsd).toBe(151);
    expect(calls).toBe(1);

    // Past freshMs: returns stale 151, triggers background refresh which fails, keeps 151.
    fail = true;
    clock.advance(1);
    const stale = decode(MarketSnapshotSchema, await (await app.fetch("/api/v1/market")).text());
    await flush();
    expect(stale.ok && stale.value.tokens[0]?.priceUsd).toBe(151);
    expect(calls).toBe(2);

    // Next stale request triggers refresh again and recovers to 153.
    fail = false;
    await app.fetch("/api/v1/market");
    await flush();
    const refreshed = decode(
      MarketSnapshotSchema,
      await (await app.fetch("/api/v1/market")).text(),
    );
    expect(refreshed.ok && refreshed.value.tokens[0]?.priceUsd).toBe(153);
    expect(calls).toBe(3);
  });

  it("answers 200 with source: null when coinMarkets is absent or fails on a cold cache", async () => {
    const unwired = setup(undefined);
    const resUnwired = await unwired.app.fetch("/api/v1/market");
    expect(resUnwired.status).toBe(200);
    expect(resUnwired.headers.get("cache-control")).toBe("no-store");
    const parsedUnwired = decode(MarketSnapshotSchema, await resUnwired.text());
    if (!parsedUnwired.ok) throw new Error(parsedUnwired.issues.join("; "));
    expect(parsedUnwired.value.source).toBeNull();
    expect(parsedUnwired.value.tokens).toHaveLength(REVIEWED_TOKENS.length);
    expect(parsedUnwired.value.tokens.every((t) => t.priceUsd === null)).toBe(true);

    let fail = true;
    const flaky = setup(async () =>
      fail
        ? { ok: false, reason: "unreachable", retryAt: null }
        : { ok: true, value: new Map([["solana", SOL_ITEM]]) },
    );
    const failedRes = await flaky.app.fetch("/api/v1/market");
    expect(failedRes.status).toBe(200);
    const failed = decode(MarketSnapshotSchema, await failedRes.text());
    expect(failed.ok && failed.value.source).toBeNull();

    // Failure was not cached: next request recovers.
    fail = false;
    const okRes = await flaky.app.fetch("/api/v1/market");
    const ok = decode(MarketSnapshotSchema, await okRes.text());
    expect(ok.ok && ok.value.source).toBe("coingecko");
    expect(ok.ok && ok.value.tokens[0]?.priceUsd).toBe(152.4);
  });

  it("attaches Jupiter Token API v2 holders, liquidityUsd, and buySharePct in parallel and fails closed on Jupiter outage", async () => {
    const solMint = REVIEWED_TOKENS[0]?.mint;
    if (solMint === undefined) throw new Error("expected reviewed tokens");

    const parsed = parseJupiterTokenStats([
      {
        id: solMint,
        usdPrice: 152.45,
        mcap: 72_100_000_000,
        holderCount: 3_820_662,
        liquidity: 1_027_261_702.5,
        stats24h: {
          buyVolume: 60_000,
          sellVolume: 40_000,
          volumeChange: 14.25,
          priceChange: 5.5,
        },
      },
      {
        id: "neg-vol",
        holderCount: 500,
        liquidity: 120_000,
        stats24h: { buyVolume: 30_000, sellVolume: 70_000, volumeChange: -22.8 },
      },
      {
        id: "dust-vol",
        usdPrice: 71.3,
        mcap: 98_400_000,
        holderCount: 4_237,
        liquidity: 98_400_000,
        stats24h: { buyVolume: 55, sellVolume: 37, volumeChange: -99.9, priceChange: 7.5 },
      },
      {
        id: "bad-numbers",
        holderCount: -5,
        liquidity: Number.NaN,
        stats24h: { buyVolume: 0, sellVolume: 0, volumeChange: Number.NaN },
      },
    ]);
    expect(parsed.get(solMint)).toEqual({
      holders: 3_820_662,
      liquidityUsd: 1_027_261_702.5,
      buySharePct: 60,
      buyVolume24hUsd: 60_000,
      sellVolume24hUsd: 40_000,
      volumeChange24hPct: 14.25,
      priceUsd: 152.45,
      marketCapUsd: 72_100_000_000,
      change24hPct: 5.5,
      volume24hUsd: 100_000,
    });
    expect(parsed.get("neg-vol")).toEqual({
      holders: 500,
      liquidityUsd: 120_000,
      buySharePct: 30,
      buyVolume24hUsd: 30_000,
      sellVolume24hUsd: 70_000,
      volumeChange24hPct: -22.8,
      priceUsd: null,
      marketCapUsd: null,
      change24hPct: null,
      volume24hUsd: 100_000,
    });
    // Dust 24h DEX volume (< $10K) fails closed to buySharePct: null while preserving live price/MCap
    expect(parsed.get("dust-vol")).toEqual({
      holders: 4_237,
      liquidityUsd: 98_400_000,
      buySharePct: null,
      buyVolume24hUsd: 55,
      sellVolume24hUsd: 37,
      volumeChange24hPct: -99.9,
      priceUsd: 71.3,
      marketCapUsd: 98_400_000,
      change24hPct: 7.5,
      volume24hUsd: 92,
    });
    expect(parsed.get("bad-numbers")).toEqual({
      holders: null,
      liquidityUsd: null,
      buySharePct: null,
      buyVolume24hUsd: null,
      sellVolume24hUsd: null,
      volumeChange24hPct: null,
      priceUsd: null,
      marketCapUsd: null,
      change24hPct: null,
      volume24hUsd: null,
    });

    const seenHeaders: Record<string, string>[] = [];
    const seenUrls: string[] = [];
    const loader = createJupiterStatsLoader({
      apiKey: {
        reveal: () => "test-jup-key",
        toString: () => "[redacted]",
        toJSON: () => "[redacted]",
      },
      fetch: async (input, init) => {
        seenUrls.push(String(input));
        seenHeaders.push((init?.headers as Record<string, string>) ?? {});
        return new Response(
          JSON.stringify([
            {
              id: solMint,
              holderCount: 3_820_662,
              liquidity: 1_027_261_702.5,
              stats24h: { buyVolume: 65_000, sellVolume: 35_000, volumeChange: -8.4 },
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const { app } = setup(
      async () => ({ ok: true, value: new Map([["solana", SOL_ITEM]]) }),
      loader,
    );
    const res = await app.fetch("/api/v1/market");
    expect(res.status).toBe(200);
    expect(seenUrls).toHaveLength(1);
    expect(seenHeaders[0]?.["x-api-key"]).toBe("test-jup-key");
    const decoded = decode(MarketSnapshotSchema, await res.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    expect(decoded.value.tokens[0]).toMatchObject({
      mint: solMint,
      priceUsd: 152.4,
      holders: 3_820_662,
      liquidityUsd: 1_027_261_702.5,
      buySharePct: 65,
      buyVolume24hUsd: 65_000,
      sellVolume24hUsd: 35_000,
      volumeChange24hPct: -8.4,
    });

    // Dead CoinGecko feed (zero volume & null 24h change, like stale dSOL) falls back to live Jupiter price/MCap.
    const dsol = REVIEWED_TOKENS.find((t) => t.symbol === "dSOL");
    if (dsol !== undefined && dsol.coingeckoId !== null) {
      const deadCgId = dsol.coingeckoId;
      const fallbackSetup = setup(
        async () => ({
          ok: true,
          value: new Map([
            [
              deadCgId,
              {
                ...SOL_ITEM,
                id: deadCgId,
                priceUsd: 128.92,
                change24hPct: null,
                marketCapUsd: 294_000_000,
                volume24hUsd: 0,
              },
            ],
          ]),
        }),
        async () =>
          new Map([
            [
              dsol.mint,
              {
                holders: 4_237,
                liquidityUsd: 98_400_000,
                buySharePct: null,
                buyVolume24hUsd: 55,
                sellVolume24hUsd: 37,
                volumeChange24hPct: -99.9,
                priceUsd: 71.3,
                marketCapUsd: 98_400_000,
                change24hPct: 7.57,
                volume24hUsd: 92,
              },
            ],
          ]),
      );
      const fbRes = await fallbackSetup.app.fetch("/api/v1/market");
      const fbDec = decode(MarketSnapshotSchema, await fbRes.text());
      if (!fbDec.ok) throw new Error(fbDec.issues.join("; "));
      const fbRow = fbDec.value.tokens.find((t) => t.mint === dsol.mint);
      expect(fbRow).toMatchObject({
        priceUsd: 71.3,
        change24hPct: 7.57,
        marketCapUsd: 98_400_000,
        buySharePct: null,
      });
    }

    // When Jupiter fails (503/network), /api/v1/market still answers 200 with CoinGecko data and null stats.
    const failingLoader = createJupiterStatsLoader({
      fetch: async () => new Response("error", { status: 503 }),
    });
    const degradedJup = setup(
      async () => ({ ok: true, value: new Map([["solana", SOL_ITEM]]) }),
      failingLoader,
    );
    const okRes = await degradedJup.app.fetch("/api/v1/market");
    expect(okRes.status).toBe(200);
    const okDecoded = decode(MarketSnapshotSchema, await okRes.text());
    if (!okDecoded.ok) throw new Error(okDecoded.issues.join("; "));
    expect(okDecoded.value.source).toBe("coingecko");
    expect(okDecoded.value.tokens[0]).toMatchObject({
      priceUsd: 152.4,
      holders: null,
      liquidityUsd: null,
      buySharePct: null,
      volumeChange24hPct: null,
    });
  });
});
