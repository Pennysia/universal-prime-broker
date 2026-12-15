import type { SolanaPoolScreenerQuery } from "@upb/coingecko/endpoints/pools-screener";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  createScreenerRoutes,
  SCREENER_PATH,
  type ScreenerRouteResponse,
  TOKEN_INTEL_PATH,
  type TokenIntelRouteResponse,
} from "./screener-routes";

const NOW = unixMs(1_797_100_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

function setup(
  opts: {
    failAll?: boolean;
    mintActive?: boolean;
    freezeActive?: boolean;
    honeypot?: boolean;
    lowGt?: boolean;
    thinLiq?: boolean;
    highWhale?: boolean;
    omitInfoDist?: boolean;
  } = {},
) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  const screenerQueries: SolanaPoolScreenerQuery[] = [];
  let intelCalls = 0;
  let topHoldersCalls = 0;
  let topTradersCalls = 0;
  let holdersChartCalls = 0;

  const routes = createScreenerRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    coingecko: {
      solanaPoolScreener: {
        async screen(q) {
          screenerQueries.push(q);
          if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
          return {
            ok: true,
            value: [
              {
                poolAddress: POOL_ADDR,
                name: "SOL / USDC",
                dex: "orca",
                priceUsd: 185.2,
                change5mPct: 0.6,
                change1hPct: 6.4,
                change6hPct: 4.0,
                change24hPct: 8.1,
                volume24hUsd: 12_000_000,
                reserveUsd: 3_000_000,
                fdvUsd: 88_000_000_000,
                marketCapUsd: 82_000_000_000,
                buys24h: 700,
                sells24h: 300,
                buyers24h: 400,
                sellers24h: 220,
                poolCreatedAt: new Date(NOW - 12 * 3_600_000).toISOString(),
                baseTokenMint: SOL_MINT,
                quoteTokenMint: USDC_MINT,
              },
            ],
          };
        },
      },
      solanaTokenInfo: {
        async load(targetMint) {
          intelCalls += 1;
          if (opts.failAll) return { ok: false, reason: "rate_limited", retryAt: null };
          return {
            ok: true,
            value: {
              mint: targetMint,
              name: "Solana",
              symbol: "SOL",
              decimals: 9,
              coingeckoCoinId: "solana",
              gtScore: opts.lowGt ? 42 : 92,
              gtScoreDetails: {
                pool: 95,
                transaction: 90,
                creation: 88,
                info: 100,
                holders: 85,
              },
              mintAuthority: opts.mintActive ? "yes" : "no",
              freezeAuthority: opts.freezeActive ? "yes" : "no",
              isHoneypot: opts.honeypot ? "yes" : "no",
              holdersCount: 1_200_000,
              holderDistribution: opts.omitInfoDist
                ? null
                : {
                    top10Pct: opts.highWhale ? 68 : 22,
                    next10Pct: 10,
                    next20Pct: 8,
                    restPct: 60,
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
      solanaTopHolders: {
        async load(targetMint) {
          topHoldersCalls += 1;
          if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
          return {
            ok: true,
            value: {
              mint: targetMint,
              holders: [],
              top10Pct: opts.highWhale ? 68 : 22,
              top20Pct: 35,
              observedAt: NOW,
            },
          };
        },
      },
      solanaTopTraders: {
        async load(targetMint) {
          topTradersCalls += 1;
          if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
          return {
            ok: true,
            value: {
              mint: targetMint,
              traders: [
                {
                  address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
                  label: "Smart Money",
                  realizedPnlUsd: 25_000,
                  unrealizedPnlUsd: 4_200,
                  avgBuyPriceUsd: 165,
                  avgSellPriceUsd: 190,
                  totalBuyUsd: 100_000,
                  totalSellUsd: 125_000,
                  totalBuyCount: 8,
                  totalSellCount: 5,
                  explorerUrl:
                    "https://solscan.io/account/9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
                },
              ],
              observedAt: NOW,
            },
          };
        },
      },
      solanaHoldersChart: {
        async load(targetMint, days = "7") {
          holdersChartCalls += 1;
          if (opts.failAll) return { ok: false, reason: "unreachable", retryAt: null };
          return {
            ok: true,
            value: {
              mint: targetMint,
              days,
              points: [
                { ts: NOW - 7 * 86_400_000, count: 100_000 },
                { ts: NOW, count: 108_000 },
              ],
              earliestCount: 100_000,
              latestCount: 108_000,
              changePct: 8,
              observedAt: NOW,
            },
          };
        },
      },
      tokenPools: async () =>
        opts.failAll
          ? { ok: false, reason: "unreachable", retryAt: null }
          : {
              ok: true,
              value: [
                {
                  address: POOL_ADDR,
                  dex: "orca",
                  base: SOL_MINT,
                  quote: USDC_MINT,
                  reserveUsd: opts.thinLiq ? "12000" : "45000000",
                },
              ],
            },
    },
  });

  const app = routeHarness(routes, { clock, log, timers });
  return {
    app,
    routes,
    screenerQueries,
    getIntelCalls: () => intelCalls,
    getTopHoldersCalls: () => topHoldersCalls,
    getTopTradersCalls: () => topTradersCalls,
    getHoldersChartCalls: () => holdersChartCalls,
  };
}

describe("CoinGecko Pro screener and pre-trade token intel routes", () => {
  it("declares public access on both routes and applies presets + explicit overrides on /screener", async () => {
    const { app, routes, screenerQueries } = setup();
    for (const r of routes) expect(r.access).toBe("public");
    expect(routes.map((r) => r.path)).toEqual([SCREENER_PATH, TOKEN_INTEL_PATH]);

    const res = await app.fetch(
      `${SCREENER_PATH}?preset=quality_momentum&dexes=orca,raydium&volMin=250000`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ScreenerRouteResponse;
    expect(body.preset).toBe("quality_momentum");
    expect(body.reason).toBeNull();
    expect(body.pools).toHaveLength(1);
    const pool = body.pools[0];
    expect(pool?.reviewedSymbol).toBe("SOL");
    expect(pool?.buyPressurePct).toBe(70);
    expect(pool?.turnoverRatio).toBe(4);
    expect(pool?.ageHours).toBe(12);
    expect(pool?.signals.map((s) => s.code)).toEqual(
      expect.arrayContaining(["buy_flow", "new_pool", "deep_liq", "hot_turnover", "breakout_1h"]),
    );
    expect(pool?.assetProfile).toBe("reviewed");
    expect(pool?.evaluation.modelLabel).toBe("Pennysia Screener Model");
    expect(pool?.evaluation.hardGateFailed).toBe(false);
    expect(pool?.evaluation.verdict).toBe("actionable");
    expect(pool?.evaluation.score).toBeGreaterThanOrEqual(70);

    expect(screenerQueries[0]).toMatchObject({
      sort: "h24_volume_usd_desc",
      dexes: ["orca", "raydium"],
      volume24hUsdMin: 250_000,
      reserveUsdMin: 50_000,
      checks: ["good_gt_score"],
      page: 1,
    });

    // Rejects invalid query params with 400.
    expect((await app.fetch(`${SCREENER_PATH}?preset=bogus`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?dexes=unknown_dex`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?dexes=phoenix`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?fdvMin=5000&fdvMax=1000`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?preset=deep_liquidity&liqMax=10000`)).status).toBe(
      400,
    );
    expect((await app.fetch(`${SCREENER_PATH}?page=1.5`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?ageMaxHours=0.5`)).status).toBe(400);
    expect((await app.fetch(`${SCREENER_PATH}?evil=1`)).status).toBe(400);
  });

  it("returns structured pre-trade alerts and risk levels on /tokens/:key/intel and caches per mint", async () => {
    const clean = setup();
    const res = await clean.app.fetch("/api/v1/tokens/SOL/intel");
    expect(res.status).toBe(200);
    const body = (await res.json()) as TokenIntelRouteResponse;
    expect(body.mint).toBe(SOL_MINT);
    expect(body.riskLevel).toBe("low");
    expect(body.top10Pct).toBe(22);
    expect(body.topPoolReserveUsd).toBe(45_000_000);
    expect(body.alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining([
        "authorities_revoked",
        "gt_score_strong",
        "whale_distribution_healthy",
        "deep_liquidity",
      ]),
    );

    // Repeat call hits SWR cache (zero extra upstream calls) and skips redundant top_holders + deep fetches.
    expect((await clean.app.fetch(`/api/v1/tokens/${SOL_MINT}/intel`)).status).toBe(200);
    expect(clean.getIntelCalls()).toBe(1);
    expect(clean.getTopHoldersCalls()).toBe(0);
    expect(clean.getTopTradersCalls()).toBe(0);
    expect(clean.getHoldersChartCalls()).toBe(0);

    // Opt-in ?deep=1 loads Analyst top_traders + 7d holders_chart and caches them separately.
    const deepRes = await clean.app.fetch("/api/v1/tokens/SOL/intel?deep=1");
    expect(deepRes.status).toBe(200);
    const deepBody = (await deepRes.json()) as TokenIntelRouteResponse;
    expect(deepBody.topTraders).toHaveLength(1);
    expect(deepBody.topTraders?.[0]?.realizedPnlUsd).toBe(25_000);
    expect(deepBody.holdersChart?.changePct).toBe(8);
    expect(clean.getTopTradersCalls()).toBe(1);
    expect(clean.getHoldersChartCalls()).toBe(1);
    expect((await clean.app.fetch("/api/v1/tokens/SOL/intel?deep=1")).status).toBe(200);
    expect(clean.getTopTradersCalls()).toBe(1);
    expect(clean.getHoldersChartCalls()).toBe(1);

    // Trending preset + hasSocial + quote filter forward cleanly with zero extra calls.
    const trendRes = await clean.app.fetch(
      `${SCREENER_PATH}?preset=trending_1h&hasSocial=true&quote=usdc`,
    );
    expect(trendRes.status).toBe(200);
    expect(clean.screenerQueries.at(-1)).toMatchObject({
      sort: "h1_trending",
      checks: ["has_social"],
      quoteTokenAddresses: [USDC_MINT],
    });
    expect((await clean.app.fetch(`${SCREENER_PATH}?quote=eth`)).status).toBe(400);

    // Falls back to top_holders when token/info lacks holderDistribution.
    const fallback = setup({ omitInfoDist: true, highWhale: true });
    const fbRes = await fallback.app.fetch("/api/v1/tokens/SOL/intel");
    const fbBody = (await fbRes.json()) as TokenIntelRouteResponse;
    expect(fbBody.top10Pct).toBe(68);
    expect(fallback.getTopHoldersCalls()).toBe(1);

    // Risky token triggers high risk level with danger/warn advisories including honeypot flag.
    const risky = setup({
      freezeActive: true,
      honeypot: true,
      lowGt: true,
      thinLiq: true,
      highWhale: true,
    });
    const riskyRes = await risky.app.fetch("/api/v1/tokens/SOL/intel");
    const riskyBody = (await riskyRes.json()) as TokenIntelRouteResponse;
    expect(riskyBody.riskLevel).toBe("high");
    expect(riskyBody.alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining([
        "honeypot_flagged",
        "freeze_authority_active",
        "gt_score_low",
        "whale_concentration_high",
        "thin_liquidity",
      ]),
    );

    // Bad token key returns 400.
    expect((await clean.app.fetch("/api/v1/tokens/not-a-valid-key/intel")).status).toBe(400);
  });

  it("fails closed with no-store when CoinGecko upstream fails", async () => {
    const { app } = setup({ failAll: true });
    const scrRes = await app.fetch(SCREENER_PATH);
    expect(scrRes.status).toBe(200);
    expect(scrRes.headers.get("cache-control")).toBe("no-store");
    const scrBody = (await scrRes.json()) as ScreenerRouteResponse;
    expect(scrBody.pools).toEqual([]);
    expect(scrBody.reason).toBe("unreachable");

    const intelRes = await app.fetch("/api/v1/tokens/SOL/intel");
    expect(intelRes.status).toBe(200);
    expect(intelRes.headers.get("cache-control")).toBe("no-store");
    const intelBody = (await intelRes.json()) as TokenIntelRouteResponse;
    expect(intelBody.riskLevel).toBe("unknown");
    expect(intelBody.alerts).toEqual([]);
    expect(intelBody.reason).toBe("rate_limited");
  });

  it("distinguishes custodial/treasury vaults on reviewed blue-chips from unreviewed whale risk", async () => {
    const highTop10 = setup({ highWhale: true });

    // Reviewed blue-chip (SOL & JUP) with 68% raw top-10 share + strong GT/liquidity -> info note, low risk.
    const solRes = await highTop10.app.fetch("/api/v1/tokens/SOL/intel");
    const solBody = (await solRes.json()) as TokenIntelRouteResponse;
    expect(solBody.reviewedSymbol).toBe("SOL");
    expect(solBody.assetProfile).toBe("reviewed");
    expect(solBody.riskLevel).toBe("low");
    const solVault = solBody.alerts.find((a) => a.code === "custodial_vault_concentration");
    expect(solVault?.severity).toBe("info");
    expect(solVault?.detail).toContain("staking pools");
    expect(solVault?.detail).toContain("exchange custody");
    expect(solVault?.detail).toContain("protocol treasury");
    expect(solBody.alerts.some((a) => a.code === "whale_concentration_high")).toBe(false);

    const jupRes = await highTop10.app.fetch("/api/v1/tokens/JUP/intel");
    const jupBody = (await jupRes.json()) as TokenIntelRouteResponse;
    expect(jupBody.reviewedSymbol).toBe("JUP");
    expect(jupBody.riskLevel).toBe("low");
    expect(jupBody.alerts.some((a) => a.code === "custodial_vault_concentration")).toBe(true);

    // Unreviewed long-tail Solana mint with identical 68% top-10 share -> strict danger & high risk.
    const longTailMint = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    const ltRes = await highTop10.app.fetch(`/api/v1/tokens/${longTailMint}/intel`);
    const ltBody = (await ltRes.json()) as TokenIntelRouteResponse;
    expect(ltBody.reviewedSymbol).toBeNull();
    expect(ltBody.assetProfile).toBe("long_tail");
    expect(ltBody.riskLevel).toBe("high");
    const ltAlert = ltBody.alerts.find((a) => a.code === "whale_concentration_high");
    expect(ltAlert?.severity).toBe("danger");

    // Regulated reviewed issuers (USDC & NVDAx) with compliance mint/freeze + custody vaults -> info, low risk
    const regulated = setup({ mintActive: true, freezeActive: true, highWhale: true });
    for (const sym of ["USDC", "NVDAx"] as const) {
      const regRes = await regulated.app.fetch(`/api/v1/tokens/${sym}/intel`);
      const regBody = (await regRes.json()) as TokenIntelRouteResponse;
      expect(regBody.riskLevel).toBe("low");
      expect(regBody.alerts.map((a) => a.code)).toEqual(
        expect.arrayContaining([
          "regulated_freeze_authority",
          "regulated_mint_authority",
          "custodial_vault_concentration",
        ]),
      );
      expect(regBody.alerts.some((a) => a.severity === "danger")).toBe(false);
    }

    // Degraded regulated token (low GT + active freeze) still fails closed to high risk
    const degradedReg = setup({ freezeActive: true, lowGt: true, highWhale: true });
    const degRes = await degradedReg.app.fetch("/api/v1/tokens/USDC/intel");
    const degBody = (await degRes.json()) as TokenIntelRouteResponse;
    expect(degBody.riskLevel).toBe("high");
    expect(degBody.alerts.some((a) => a.code === "freeze_authority_active")).toBe(true);
  });

  it("falls back to Demo+ solanaNetworkPools with fallback=network_pools on megafilter plan_error", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const pages: number[] = [];
    const routes = createScreenerRoutes({
      clock,
      cache,
      tokens: REVIEWED_TOKENS,
      coingecko: {
        solanaPoolScreener: {
          async screen() {
            return { ok: false, reason: "plan_error", retryAt: null };
          },
        },
        async solanaNetworkPools(page = 1) {
          pages.push(page);
          return {
            ok: true,
            value: {
              pools: [
                {
                  poolAddress: POOL_ADDR,
                  name: "SOL / USDC",
                  dex: "orca",
                  priceUsd: 185.2,
                  change1hPct: 1.5,
                  change24hPct: 6.2,
                  volume24hUsd: 9_000_000,
                  reserveUsd: 4_000_000,
                  fdvUsd: 88_000_000_000,
                  marketCapUsd: 82_000_000_000,
                  buys24h: 650,
                  sells24h: 350,
                  poolCreatedAt: unixMs(NOW - 48 * 3_600_000),
                  baseTokenMint: SOL_MINT,
                  quoteTokenMint: USDC_MINT,
                },
              ],
              observedAt: NOW,
            },
          };
        },
      },
    });
    const app = routeHarness(routes, { clock, log, timers });
    const res = await app.fetch(`${SCREENER_PATH}?preset=deep_liquidity&page=2`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ScreenerRouteResponse;
    expect(body.fallback).toBe("network_pools");
    expect(body.reason).toBeNull();
    expect(body.pools).toHaveLength(1);
    expect(body.pools[0]?.reviewedSymbol).toBe("SOL");
    expect(body.pools[0]?.change5mPct).toBeNull();
    expect(pages).toEqual([2]);
  });
});
