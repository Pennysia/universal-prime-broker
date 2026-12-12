import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  createAnalystRoutes,
  DERIVATIVES_PATH,
  type DerivativesRouteResponse,
  TOKEN_HOLDERS_PATH,
  TOP_POOLS_PATH,
  type TokenHoldersRouteResponse,
  type TopPoolsRouteResponse,
} from "./analyst-routes";

const NOW = unixMs(1_797_100_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const CUSTOM_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

function setup(opts: { failAll?: boolean; planErrorHolders?: boolean } = {}) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });

  const routes = createAnalystRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    coingecko: {
      derivatives: {
        exchanges: async () =>
          opts.failAll
            ? { ok: false, reason: "unreachable", retryAt: null }
            : {
                ok: true,
                value: [
                  {
                    id: "hyperliquid",
                    name: "Hyperliquid",
                    openInterestBtc: 45_000,
                    tradeVolume24hBtc: 82_000,
                    perpetualsCount: 235,
                    futuresCount: 0,
                    yearEstablished: 2023,
                    image: "https://coin-images.coingecko.com/markets/images/1/small/hl.png",
                  },
                ],
              },
        tickers: async () =>
          opts.failAll
            ? { ok: false, reason: "unreachable", retryAt: null }
            : {
                ok: true,
                value: [
                  {
                    market: "Hyperliquid",
                    symbol: "SOL-USD",
                    indexId: "SOL",
                    priceUsd: 185.2,
                    priceChange24hPct: 4.1,
                    fundingRatePct: 0.0012,
                    openInterestUsd: 320_000_000,
                    volume24hUsd: 890_000_000,
                    basisPct: 0.02,
                    spreadPct: 0.01,
                  },
                ],
              },
      },
      solanaTopPools: {
        load: async () =>
          opts.failAll
            ? { ok: false, reason: "unreachable", retryAt: null }
            : {
                ok: true,
                value: [
                  {
                    poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
                    name: "SOL / USDC",
                    dex: "orca",
                    priceUsd: 185.2,
                    change24hPct: 4.1,
                    volume24hUsd: 140_000_000,
                    reserveUsd: 52_000_000,
                    fdvUsd: 88_000_000_000,
                    buys24h: 18_500,
                    sells24h: 16_200,
                    baseTokenMint: SOL_MINT,
                  },
                ],
              },
      },
      solanaTopHolders: {
        load: async (m) =>
          opts.planErrorHolders || opts.failAll
            ? {
                ok: false,
                reason: opts.planErrorHolders ? "plan_error" : "unreachable",
                retryAt: null,
              }
            : {
                ok: true,
                value: {
                  mint: m,
                  holders: [
                    {
                      rank: 1,
                      address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
                      label: "Raydium Authority",
                      amount: "1200000",
                      percentage: 14.5,
                      valueUsd: 222_000_000,
                    },
                  ],
                  top10Pct: 38.2,
                  top20Pct: 49.6,
                  observedAt: NOW,
                },
              },
      },
    },
  });

  return { app: routeHarness(routes, { clock, log, timers }), routes };
}

describe("CoinGecko Analyst Pro routes (derivatives, top pools, token holders)", () => {
  it("declares all 3 public routes and serves derivatives, top pools, and symbol/mint holders", async () => {
    const { app, routes } = setup();
    expect(routes.every((r) => r.access === "public")).toBe(true);
    expect(routes.map((r) => r.path)).toEqual([
      DERIVATIVES_PATH,
      TOP_POOLS_PATH,
      TOKEN_HOLDERS_PATH,
    ]);

    const dRes = await app.fetch(DERIVATIVES_PATH);
    expect(dRes.status).toBe(200);
    expect(dRes.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=180",
    );
    const dBody = (await dRes.json()) as DerivativesRouteResponse;
    expect(dBody.exchanges).toHaveLength(1);
    expect(dBody.tickers[0]?.symbol).toBe("SOL-USD");

    const pRes = await app.fetch(TOP_POOLS_PATH);
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as TopPoolsRouteResponse;
    expect(pBody.pools).toHaveLength(1);
    expect(pBody.pools[0]?.dex).toBe("orca");

    // Case-insensitive reviewed symbol resolution.
    const hSym = await app.fetch("/api/v1/tokens/sol/top-holders");
    expect(hSym.status).toBe(200);
    const hSymBody = (await hSym.json()) as TokenHoldersRouteResponse;
    expect(hSymBody).toMatchObject({
      mint: SOL_MINT,
      top10Pct: 38.2,
      top20Pct: 49.6,
      reason: null,
    });
    expect(hSymBody.holders).toHaveLength(1);

    // Direct base58 Solana mint resolution.
    const hMint = await app.fetch(`/api/v1/tokens/${CUSTOM_MINT}/top-holders`);
    expect(hMint.status).toBe(200);
    const hMintBody = (await hMint.json()) as TokenHoldersRouteResponse;
    expect(hMintBody.mint).toBe(CUSTOM_MINT);

    // Invalid symbol/mint returns HTTP 400.
    const bad = await app.fetch("/api/v1/tokens/not-a-valid-key!/top-holders");
    expect(bad.status).toBe(400);
  });

  it("fails closed with no-store on plan_error or upstream outage (never synthesizes)", async () => {
    const { app } = setup({ failAll: true, planErrorHolders: true });

    const dRes = await app.fetch(DERIVATIVES_PATH);
    expect(dRes.status).toBe(200);
    expect(dRes.headers.get("cache-control")).toBe("no-store");
    expect(await dRes.json()).toMatchObject({ exchanges: [], tickers: [] });

    const pRes = await app.fetch(TOP_POOLS_PATH);
    expect(pRes.status).toBe(200);
    expect(pRes.headers.get("cache-control")).toBe("no-store");
    expect(await pRes.json()).toMatchObject({ pools: [] });

    const hRes = await app.fetch("/api/v1/tokens/SOL/top-holders");
    expect(hRes.status).toBe(200);
    expect(hRes.headers.get("cache-control")).toBe("no-store");
    expect(await hRes.json()).toEqual({
      mint: SOL_MINT,
      holders: [],
      top10Pct: null,
      top20Pct: null,
      observedAt: null,
      reason: "plan_error",
    });
  });
});
