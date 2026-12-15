import { unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { buildSupplySegments } from "./fundamentals";
import type { TokenFundamentalsResponse } from "./fundamentals-types";
import { createMarketProRoutes } from "./intelligence-routes";

const NOW = unixMs(1_797_300_000_000);

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("GET /api/v1/tokens/:key/fundamentals", () => {
  it("computes supply allocation segments accurately with circulating, locked, and unissued slices", () => {
    const segs = buildSupplySegments({
      circulatingSupply: 3_300_000_000,
      totalSupply: 7_000_000_000,
      maxSupply: 10_000_000_000,
      nonCirculatingSupply: null,
    });
    expect(segs.map((s) => s.id)).toEqual(["circulating", "locked", "unissued"]);
    expect(segs[0]?.pct).toBeCloseTo(33, 5);
    expect(segs[1]?.pct).toBeCloseTo(37, 5);
    expect(segs[2]?.pct).toBeCloseTo(30, 5);

    expect(
      buildSupplySegments({
        circulatingSupply: null,
        totalSupply: null,
        maxSupply: null,
        nonCirculatingSupply: null,
      }),
    ).toEqual([]);
  });

  it("aggregates CoinGecko supply_breakdown, Immunefi bounty, RugCheck risks, and DefiLlama financials", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    const fakeFetch: typeof globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("immunefi.com/public-api/bounties.json")) {
        return jsonResp([
          {
            slug: "raydium",
            project: "Raydium",
            maxBounty: 505_000,
            ecosystem: ["Solana"],
            isPaused: false,
            kyc: true,
            assets: [{ id: "1" }, { id: "2" }],
            updatedDate: "2026-12-15T08:00:00.000Z",
            rewards: [
              { severity: "critical", assetType: "smart_contract", maxReward: 505_000 },
              { severity: "high", assetType: "smart_contract", fixedReward: 40_000 },
            ],
          },
        ]);
      }
      if (url.includes("api.rugcheck.xyz")) {
        return jsonResp({
          score: 120,
          score_normalised: 12,
          lpLockedPct: 98.5,
          risks: [
            {
              name: "Low concentration",
              description: "Well distributed",
              level: "info",
              score: 10,
            },
          ],
        });
      }
      if (url.includes("api.llama.fi/summary/fees/raydium?dataType=dailyRevenue")) {
        return jsonResp({
          name: "Raydium",
          category: "Dexs",
          total24h: 145_000,
          change_1d: 14.2,
          total7d: 980_000,
          total30d: 4_100_000,
          totalDataChart: [
            [1_797_120_000, 120_000],
            [1_797_206_400, 145_000],
          ],
        });
      }
      if (url.includes("api.llama.fi/summary/fees/raydium")) {
        return jsonResp({
          displayName: "Raydium",
          category: "Dexs",
          total24h: 410_000,
          change_1d: 18.5,
          total7d: 2_800_000,
          total30d: 11_500_000,
          totalDataChart: [
            [1_797_120_000, 350_000],
            [1_797_206_400, 410_000],
          ],
        });
      }
      return new Response("not found", { status: 404 });
    };

    const routes = createMarketProRoutes({
      clock,
      cache,
      tokens: REVIEWED_TOKENS,
      fetch: fakeFetch,
      coingecko: {
        coinSupplyBreakdown: async () => ({
          ok: true,
          value: {
            id: "raydium",
            symbol: "RAY",
            name: "Raydium",
            totalSupply: 555_000_000,
            circulatingSupply: 270_000_000,
            outstandingSupply: 300_000_000,
            nonCirculatingSupply: 285_000_000,
            lastUpdated: "2026-12-15T16:57:50.000Z",
            wallets: [
              {
                address: "RayTreasury11111111111111111111111111111111",
                label: "Raydium Treasury",
                blockchain: "Solana",
                balance: 285_000_000,
                pctOfTotal: 51.35,
              },
            ],
            observedAt: NOW,
          },
        }),
        coinProfile: async () => ({
          ok: true,
          value: {
            id: "raydium",
            symbol: "RAY",
            name: "Raydium",
            sentimentUpPct: 75,
            sentimentDownPct: 25,
            marketCapRank: 80,
            athUsd: 16.8,
            athChangePct: -85,
            athDate: "2021-09-12",
            atlUsd: 0.13,
            atlChangePct: 1200,
            atlDate: "2022-12-29",
            circulatingSupply: 270_000_000,
            totalSupply: 555_000_000,
            maxSupply: 555_000_000,
            priceUsd: 2.1,
            change24hPct: 4.5,
            change7dPct: 10.2,
            change30dPct: 20.1,
            change1yPct: 50.0,
            marketCapUsd: 567_000_000,
            fdvUsd: 1_165_500_000,
            volume24hUsd: 80_000_000,
            solanaMint: null,
            logoUrl: null,
            description: "Solana AMM",
            categories: ["Solana Ecosystem"],
            genesisDate: null,
            watchlistUsers: 50_000,
            community: { twitterFollowers: null, telegramUsers: null, redditSubscribers: null },
            links: {
              website: null,
              whitepaper: null,
              x: null,
              telegram: null,
              discord: null,
              github: null,
              reddit: null,
              coingecko: "https://www.coingecko.com/en/coins/raydium",
            },
            observedAt: NOW,
          },
        }),
      },
    });

    const app = routeHarness(routes, { clock, log, timers });
    const res = await app.fetch("/api/v1/tokens/RAY/fundamentals");
    expect(res.status).toBe(200);
    const body = (await res.json()) as TokenFundamentalsResponse;

    expect(body.symbol).toBe("RAY");
    expect(body.tokenomics.source).toBe("coingecko");
    expect(body.tokenomics.wallets).toHaveLength(1);
    expect(body.tokenomics.segments.map((s) => s.id)).toEqual(["circulating", "locked"]);

    expect(body.security.immunefi?.maxBountyUsd).toBe(505_000);
    expect(body.security.immunefi?.url).toBe("https://immunefi.com/bug-bounty/raydium/");
    expect(body.security.rugcheck?.scoreNormalised).toBe(12);
    expect(body.security.rugcheck?.lpLockedPct).toBe(98.5);

    expect(body.financials?.fees24hUsd).toBe(410_000);
    expect(body.financials?.revenue24hUsd).toBe(145_000);
    expect(body.financials?.series).toHaveLength(2);
    expect(body.financials?.series[1]?.feesUsd).toBe(410_000);
    expect(body.financials?.series[1]?.revenueUsd).toBe(145_000);
  });

  it("fails closed with nulls and no-store when all upstream sources fail", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    const failingFetch: typeof globalThis.fetch = async () => new Response("down", { status: 503 });
    const routes = createMarketProRoutes({
      clock,
      cache,
      tokens: REVIEWED_TOKENS,
      fetch: failingFetch,
      coingecko: {},
    });

    const app = routeHarness(routes, { clock, log, timers });
    const res = await app.fetch("/api/v1/tokens/SOL/fundamentals");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as TokenFundamentalsResponse;
    expect(body.tokenomics.source).toBeNull();
    expect(body.tokenomics.segments).toEqual([]);
    expect(body.security.immunefi).toBeNull();
    expect(body.security.rugcheck).toBeNull();
    expect(body.financials).toBeNull();
  });
});
