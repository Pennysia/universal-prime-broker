import type { HoldersChartDays } from "@upb/coingecko/endpoints/holders-chart";
import type { SolanaTopTrader } from "@upb/coingecko/endpoints/top-traders";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import type { TokenIntelRouteResponse } from "./token-intel";
import {
  computeSmartMoneyAvgEntryUsd,
  createTokenIntelRoute,
  tokenIntelQuerySchema,
} from "./token-intel-route";

const NOW = unixMs(1_797_100_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

function makeTrader(
  idx: number,
  avgBuy: number | null,
  totalBuyUsd: number | null,
): SolanaTopTrader {
  return {
    address: `9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWW${idx}`,
    label: idx === 0 ? "Smart Money Desk" : null,
    realizedPnlUsd: 10_000 * (idx + 1),
    unrealizedPnlUsd: 2_500 * (idx + 1),
    avgBuyPriceUsd: avgBuy,
    avgSellPriceUsd: avgBuy !== null ? avgBuy * 1.15 : null,
    totalBuyUsd,
    totalSellUsd: totalBuyUsd !== null ? totalBuyUsd * 1.1 : null,
    totalBuyCount: 4 + idx,
    totalSellCount: 2 + idx,
    explorerUrl: `https://solscan.io/account/9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWW${idx}`,
  };
}

function setup(
  opts: {
    traderCount?: number;
    analystError?: "plan_error" | "rate_limited" | null;
    omitAnalystLoaders?: boolean;
  } = {},
) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  const chartDaysCalls: HoldersChartDays[] = [];
  let traderCalls = 0;

  const traderCount = opts.traderCount ?? 10;
  const traders: SolanaTopTrader[] = Array.from({ length: traderCount }, (_, i) =>
    makeTrader(i, 150 + i * 5, 50_000 * (i + 1)),
  );

  const route = createTokenIntelRoute({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    coingecko: {
      solanaTokenInfo: {
        async load(targetMint) {
          return {
            ok: true,
            value: {
              mint: targetMint,
              name: "Solana",
              symbol: "SOL",
              decimals: 9,
              coingeckoCoinId: "solana",
              gtScore: 91,
              gtScoreDetails: { pool: 94, transaction: 91, creation: 88, info: 100, holders: 86 },
              mintAuthority: "no",
              freezeAuthority: "no",
              isHoneypot: "no",
              holdersCount: 1_240_000,
              holderDistribution: {
                top10Pct: 22.5,
                next10Pct: 11.2,
                next20Pct: 9.3,
                restPct: 57.0,
              },
              imageUrl: null,
              websites: ["https://solana.com/"],
              twitterHandle: "solana",
              telegramHandle: null,
              discordUrl: null,
              description: "Solana native asset",
              observedAt: NOW,
            },
          };
        },
      },
      tokenPools: async () => ({
        ok: true,
        value: [
          {
            address: POOL_ADDR,
            dex: "orca",
            base: SOL_MINT,
            quote: USDC_MINT,
            reserveUsd: "42000000",
          },
        ],
      }),
      ...(opts.omitAnalystLoaders
        ? {}
        : {
            solanaTopTraders: {
              async load(targetMint) {
                traderCalls += 1;
                if (opts.analystError) {
                  return { ok: false, reason: opts.analystError, retryAt: null };
                }
                return { ok: true, value: { mint: targetMint, traders, observedAt: NOW } };
              },
            },
            solanaHoldersChart: {
              async load(targetMint, days = "7") {
                chartDaysCalls.push(days);
                if (opts.analystError) {
                  return { ok: false, reason: opts.analystError, retryAt: null };
                }
                const span = days === "30" ? 30 : 7;
                return {
                  ok: true,
                  value: {
                    mint: targetMint,
                    days,
                    points: [
                      { ts: NOW - span * 86_400_000, count: 1_100_000 },
                      { ts: NOW, count: 1_240_000 },
                    ],
                    earliestCount: 1_100_000,
                    latestCount: 1_240_000,
                    changePct: 12.7,
                    observedAt: NOW,
                  },
                };
              },
            },
          }),
    },
  });

  const app = routeHarness([route], { clock, log, timers });
  return { app, route, chartDaysCalls, getTraderCalls: () => traderCalls };
}

describe("computeSmartMoneyAvgEntryUsd and tokenIntelQuerySchema", () => {
  it("fails closed when fewer than 3 traders have finite positive avgBuyPriceUsd", () => {
    expect(computeSmartMoneyAvgEntryUsd(null)).toBeNull();
    expect(computeSmartMoneyAvgEntryUsd([])).toBeNull();
    expect(
      computeSmartMoneyAvgEntryUsd([makeTrader(0, 100, 10_000), makeTrader(1, 110, 20_000)]),
    ).toBeNull();
    expect(
      computeSmartMoneyAvgEntryUsd([
        makeTrader(0, 100, 10_000),
        makeTrader(1, 0, 20_000),
        makeTrader(2, null, 30_000),
        makeTrader(3, 120, 40_000),
      ]),
    ).toBeNull();
  });

  it("computes volume-weighted avg entry when >= 3 traders carry buy volume, else median", () => {
    const weighted = computeSmartMoneyAvgEntryUsd([
      makeTrader(0, 100, 10_000),
      makeTrader(1, 200, 30_000),
      makeTrader(2, 150, 10_000),
    ]);
    // (100*10k + 200*30k + 150*10k) / 50k = 8500k / 50k = 170
    expect(weighted).toBeCloseTo(170, 6);

    const medianOdd = computeSmartMoneyAvgEntryUsd([
      makeTrader(0, 100, null),
      makeTrader(1, 250, null),
      makeTrader(2, 140, null),
    ]);
    expect(medianOdd).toBe(140);

    const medianEven = computeSmartMoneyAvgEntryUsd([
      makeTrader(0, 100, 0),
      makeTrader(1, 200, 0),
      makeTrader(2, 140, 0),
      makeTrader(3, 160, 0),
    ]);
    expect(medianEven).toBe(150);
  });

  it("validates deep and days=7|30 query parameters strictly", () => {
    expect(tokenIntelQuerySchema.parse({})).toEqual({
      ok: true,
      value: { deep: false, days: "7" },
    });
    expect(tokenIntelQuerySchema.parse({ deep: "1", days: "30" })).toEqual({
      ok: true,
      value: { deep: true, days: "30" },
    });
    expect(tokenIntelQuerySchema.parse({ deep: "1", days: "14" }).ok).toBe(false);
    expect(tokenIntelQuerySchema.parse({ extra: "1" }).ok).toBe(false);
  });
});

describe("createTokenIntelRoute", () => {
  it("returns all 10 topTraders, 4-band holderDistribution, smartMoneyAvgEntryUsd, and caches 7d vs 30d separately", async () => {
    const { app, route, chartDaysCalls, getTraderCalls } = setup();
    expect(route.access).toBe("public");

    const res7 = await app.fetch("/api/v1/tokens/SOL/intel?deep=1");
    expect(res7.status).toBe(200);
    const body7 = (await res7.json()) as TokenIntelRouteResponse;
    expect(body7.topTraders).toHaveLength(10);
    expect(body7.topTraders?.[9]?.avgBuyPriceUsd).toBe(195);
    expect(body7.holderDistribution).toEqual({
      top10Pct: 22.5,
      next10Pct: 11.2,
      next20Pct: 9.3,
      restPct: 57.0,
    });
    expect(body7.smartMoneyAvgEntryUsd).not.toBeNull();
    expect(body7.smartMoneyAvgEntryUsd).toBeGreaterThan(150);
    expect(body7.holdersChart?.days).toBe("7");
    expect(body7.topTradersReason).toBeNull();
    expect(body7.holdersChartReason).toBeNull();

    // 30d request bypasses 7d cache and passes days="30" upstream.
    const res30 = await app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=30");
    expect(res30.status).toBe(200);
    const body30 = (await res30.json()) as TokenIntelRouteResponse;
    expect(body30.holdersChart?.days).toBe("30");
    expect(chartDaysCalls).toEqual(["7", "30"]);
    expect(getTraderCalls()).toBe(2);

    // Repeat 30d request hits SWR cache (zero extra upstream calls).
    expect((await app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=30")).status).toBe(200);
    expect(chartDaysCalls).toEqual(["7", "30"]);

    // Invalid days rejected with 400.
    expect((await app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=90")).status).toBe(400);
  });

  it("fails closed with null smartMoneyAvgEntryUsd and explicit reasons on keyless/demo tiers", async () => {
    const unauth = setup({ analystError: "plan_error" });
    const res = await unauth.app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=30");
    expect(res.status).toBe(200);
    const body = (await res.json()) as TokenIntelRouteResponse;
    expect(body.reason).toBeNull();
    expect(body.holderDistribution?.top10Pct).toBe(22.5);
    expect(body.topTraders).toBeNull();
    expect(body.topTradersReason).toBe("plan_error");
    expect(body.smartMoneyAvgEntryUsd).toBeNull();
    expect(body.holdersChart).toBeNull();
    expect(body.holdersChartReason).toBe("plan_error");

    const keyless = setup({ omitAnalystLoaders: true });
    const kRes = await keyless.app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=30");
    const kBody = (await kRes.json()) as TokenIntelRouteResponse;
    expect(kBody.topTraders).toBeNull();
    expect(kBody.topTradersReason).toBe("unavailable");
    expect(kBody.holdersChart).toBeNull();
    expect(kBody.holdersChartReason).toBe("unavailable");
    expect(kBody.smartMoneyAvgEntryUsd).toBeNull();

    const sparse = setup({ traderCount: 2 });
    const sBody = (await (
      await sparse.app.fetch("/api/v1/tokens/SOL/intel?deep=1&days=30")
    ).json()) as TokenIntelRouteResponse;
    expect(sBody.topTraders).toHaveLength(2);
    expect(sBody.smartMoneyAvgEntryUsd).toBeNull();
  });
});
