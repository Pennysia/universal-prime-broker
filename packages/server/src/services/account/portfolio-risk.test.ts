import type { CoinSupplyBreakdownData } from "@upb/coingecko/endpoints/supply-breakdown";
import type { SolanaOnchainTokenInfo } from "@upb/coingecko/endpoints/token-info";
import { mint, raw, type TokenInfo, unixMs, wallet } from "@upb/core/model/amount";
import { WSOL_MINT } from "@upb/solana/constants";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import type { PortfolioHolding, PortfolioView } from "./portfolio";
import { createPortfolioRiskRoute } from "./portfolio-risk";
import {
  type PerpHedgeMarketQuote,
  type PortfolioRiskResponse,
  selectCheapestShortHedge,
} from "./portfolio-risk-types";

const OWNER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const JUP_MINT = mint(testKeypair(81).wallet);
const BONK_MINT = mint(testKeypair(82).wallet);
const NOW = unixMs(1_797_000_000_000);

const SOL_TOKEN: TokenInfo = {
  mint: WSOL_MINT,
  symbol: "SOL",
  name: "Solana",
  decimals: 9,
  program: "spl-token",
  coingeckoId: "solana",
  logoUrl: null,
  referencePool: null,
};
const JUP_TOKEN: TokenInfo = {
  mint: JUP_MINT,
  symbol: "JUP",
  name: "Jupiter",
  decimals: 6,
  program: "spl-token",
  coingeckoId: "jupiter-exchange-solana",
  logoUrl: null,
  referencePool: null,
};
const BONK_TOKEN: TokenInfo = {
  mint: BONK_MINT,
  symbol: "BONK",
  name: "Bonk",
  decimals: 5,
  program: "spl-token",
  coingeckoId: null,
  logoUrl: null,
  referencePool: null,
};
const TOKENS: readonly TokenInfo[] = [SOL_TOKEN, JUP_TOKEN, BONK_TOKEN];

function holding(t: TokenInfo, valueUsd: number, native = false): PortfolioHolding {
  return {
    mint: t.mint,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    native,
    raw: raw(1_000_000_000n),
    priceUsd: 1,
    change24hPct: 0,
    priceSource: "coingecko",
    priceObservedAt: NOW,
    priceAgeMs: 100,
    priceReason: null,
    valueUsd,
  };
}

describe("selectCheapestShortHedge", () => {
  it("picks highest positive funding on CLOB venues (short earns) and respects jupiter_perps borrow", () => {
    const markets: PerpHedgeMarketQuote[] = [
      { venue: "jupiter_perps", symbol: "SOL-PERP", fundingRateHourlyBps: 0.4, maxLeverage: 50 },
      { venue: "pacifica", symbol: "SOL", fundingRateHourlyBps: 0.25, maxLeverage: 20 },
      { venue: "hyperliquid", symbol: "SOL", fundingRateHourlyBps: 0.6, maxLeverage: 20 },
      { venue: "phoenix", symbol: "1000BONK-PERP", fundingRateHourlyBps: -0.15, maxLeverage: 10 },
      { venue: "hyperliquid", symbol: "kBONK", fundingRateHourlyBps: 0.05, maxLeverage: 10 },
    ];

    const solHedge = selectCheapestShortHedge("SOL", markets);
    expect(solHedge).toEqual({
      venue: "hyperliquid",
      symbol: "SOL",
      fundingRateHourlyBps: 0.6,
      shortCostHourlyBps: -0.6,
      maxLeverage: 20,
      href: "/t/SOL?mode=perp&side=short",
    });

    const bonkHedge = selectCheapestShortHedge("BONK", markets);
    expect(bonkHedge?.venue).toBe("hyperliquid");
    expect(bonkHedge?.shortCostHourlyBps).toBe(-0.05);
    expect(bonkHedge?.href).toBe("/t/BONK?mode=perp&side=short");

    expect(selectCheapestShortHedge("UNKNOWN", markets)).toBeNull();
  });
});

describe("GET /api/v1/account/risk", () => {
  it("validates wallet query strictly and declares access: public", async () => {
    const clock = fixedClock(NOW);
    const route = createPortfolioRiskRoute({
      clock,
      loadPortfolio: async () => ({
        wallet: OWNER,
        totalUsd: 0,
        holdings: [],
        unpricedCount: 0,
        recentOrders: [],
        fetchedAt: NOW,
      }),
    });
    expect(route.access).toBe("public");
    const app = routeHarness([route], { clock, log: captureLog(), timers: fakeTimers(clock) });

    expect((await app.fetch("/api/v1/account/risk")).status).toBe(400);
    expect((await app.fetch("/api/v1/account/risk?wallet=bad")).status).toBe(400);
    expect((await app.fetch(`/api/v1/account/risk?wallet=${OWNER}&extra=1`)).status).toBe(400);
  });

  it("audits overhang, authority flags, RugCheck, and perp hedge while failing closed to null", async () => {
    const clock = fixedClock(NOW);
    const log = captureLog();
    const timers = fakeTimers(clock);
    const cache = createCacheFactory({ clock, log, timers });

    const view: PortfolioView = {
      wallet: OWNER,
      totalUsd: 10_000,
      holdings: [
        holding(JUP_TOKEN, 6_000),
        holding(BONK_TOKEN, 3_000),
        holding(SOL_TOKEN, 1_000, true),
      ],
      unpricedCount: 0,
      recentOrders: [],
      fetchedAt: NOW,
    };

    const jupSupply: CoinSupplyBreakdownData = {
      id: "jupiter-exchange-solana",
      symbol: "JUP",
      name: "Jupiter",
      totalSupply: 10_000_000_000,
      circulatingSupply: 3_000_000_000,
      outstandingSupply: 10_000_000_000,
      nonCirculatingSupply: 7_000_000_000,
      lastUpdated: "2026-12-15T10:00:00Z",
      wallets: [
        {
          address: "JupTreasuryWallet111111111111111111111111111",
          label: "Community Treasury Multisig",
          blockchain: "solana",
          balance: 4_500_000_000,
          pctOfTotal: 45,
        },
      ],
      observedAt: NOW,
    };

    const jupInfo: SolanaOnchainTokenInfo = {
      mint: JUP_MINT,
      name: "Jupiter",
      symbol: "JUP",
      decimals: 6,
      coingeckoCoinId: "jupiter-exchange-solana",
      gtScore: 86,
      gtScoreDetails: null,
      mintAuthority: "no",
      freezeAuthority: "no",
      isHoneypot: "no",
      holdersCount: 500_000,
      holderDistribution: { top10Pct: 68.5, next10Pct: 10, next20Pct: 5, restPct: 16.5 },
      imageUrl: null,
      websites: [],
      twitterHandle: null,
      telegramHandle: null,
      discordUrl: null,
      description: null,
      observedAt: NOW,
    };

    const bonkInfo: SolanaOnchainTokenInfo = {
      ...jupInfo,
      mint: BONK_MINT,
      name: "Bonk",
      symbol: "BONK",
      coingeckoCoinId: null,
      gtScore: 42,
      mintAuthority: "yes",
      freezeAuthority: "no",
    };

    const route = createPortfolioRiskRoute({
      clock,
      cache,
      tokens: TOKENS,
      loadPortfolio: async () => view,
      coingecko: {
        coinSupplyBreakdown: async (coinId) =>
          coinId === "jupiter-exchange-solana"
            ? { ok: true, value: jupSupply }
            : { ok: false, reason: "not_found", retryAt: null },
        solanaTokenInfo: {
          load: async (m) => {
            if (m === JUP_MINT) return { ok: true, value: jupInfo };
            if (m === BONK_MINT) return { ok: true, value: bonkInfo };
            return { ok: false, reason: "not_found", retryAt: null };
          },
        },
      },
      fetch: async (input) => {
        const url = String(input);
        if (url.includes(BONK_MINT)) {
          return new Response(
            JSON.stringify({
              score: 900,
              score_normalised: 65,
              lpLockedPct: 40,
              risks: [{ name: "Mintable supply", level: "danger", score: 500 }],
            }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      },
      listPerpMarkets: async () => [
        { venue: "pacifica", symbol: "JUP-PERP", fundingRateHourlyBps: 0.35, maxLeverage: 10 },
        { venue: "phoenix", symbol: "JUP-PERP", fundingRateHourlyBps: 0.1, maxLeverage: 10 },
        { venue: "hyperliquid", symbol: "SOL", fundingRateHourlyBps: 0.2, maxLeverage: 20 },
      ],
    });

    const app = routeHarness([route], { clock, log, timers });
    const res = await app.fetch(`/api/v1/account/risk?wallet=${OWNER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PortfolioRiskResponse;

    expect(body.summary).toEqual({
      auditedCount: 3,
      totalHoldings: 3,
      highOverhangCount: 1,
      authorityRiskCount: 1,
      rugDangerCount: 1,
      hedgeableCount: 2,
    });

    const jup = body.holdings.find((h) => h.symbol === "JUP");
    expect(jup?.nonCirculatingOverhangPct).toBe(70);
    expect(jup?.topNonCirculatingWallet?.label).toBe("Community Treasury Multisig");
    expect(jup?.perpHedge).toMatchObject({
      venue: "pacifica",
      symbol: "JUP-PERP",
      fundingRateHourlyBps: 0.35,
      shortCostHourlyBps: -0.35,
      href: "/t/JUP?mode=perp&side=short",
    });
    expect(jup?.severity).toBe("high");

    // Token lacking supply_breakdown MUST report null (never 0% / 100% circulating!)
    const bonk = body.holdings.find((h) => h.symbol === "BONK");
    expect(bonk?.nonCirculatingOverhangPct).toBeNull();
    expect(bonk?.supplyReason).toBe("no_coingecko_id");
    expect(bonk?.mintAuthority).toBe("yes");
    expect(bonk?.rugCheck?.dangerCount).toBe(1);
    expect(bonk?.perpHedge).toBeNull();
    expect(bonk?.severity).toBe("high");

    const sol = body.holdings.find((h) => h.symbol === "SOL");
    expect(sol?.nonCirculatingOverhangPct).toBeNull();
    expect(sol?.supplyReason).toBe("not_found");
    expect(sol?.perpHedge?.venue).toBe("hyperliquid");
  });

  it("caps audited holdings to the top 10 by value", async () => {
    const clock = fixedClock(NOW);
    const extraHoldings: PortfolioHolding[] = Array.from({ length: 12 }, (_, idx) => {
      const m = mint(testKeypair(100 + idx).wallet);
      return holding(
        {
          mint: m,
          symbol: `T${idx}`,
          name: `Token ${idx}`,
          decimals: 6,
          program: "spl-token",
          coingeckoId: null,
          logoUrl: null,
          referencePool: null,
        },
        1_000 - idx * 10,
      );
    });
    const route = createPortfolioRiskRoute({
      clock,
      loadPortfolio: async () => ({
        wallet: OWNER,
        totalUsd: 11_000,
        holdings: extraHoldings,
        unpricedCount: 0,
        recentOrders: [],
        fetchedAt: NOW,
      }),
    });
    const app = routeHarness([route], { clock, log: captureLog(), timers: fakeTimers(clock) });
    const res = await app.fetch(`/api/v1/account/risk?wallet=${OWNER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PortfolioRiskResponse;
    expect(body.summary.auditedCount).toBe(10);
    expect(body.summary.totalHoldings).toBe(12);
    expect(body.holdings).toHaveLength(10);
  });

  it("rates verified regulated stablecoins like USDT as low risk despite active issuer mint/freeze authorities", async () => {
    const clock = fixedClock(NOW);
    const USDT_MINT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
    const usdtToken: TokenInfo = {
      mint: USDT_MINT,
      symbol: "USDT",
      name: "Tether USD",
      decimals: 6,
      program: "spl-token",
      coingeckoId: "tether",
      logoUrl: null,
      referencePool: null,
    };
    const usdtInfo: SolanaOnchainTokenInfo = {
      mint: USDT_MINT,
      name: "Tether USD",
      symbol: "USDT",
      decimals: 6,
      coingeckoCoinId: "tether",
      gtScore: 79,
      gtScoreDetails: null,
      mintAuthority: "yes",
      freezeAuthority: "yes",
      isHoneypot: "no",
      holdersCount: 5_000_000,
      holderDistribution: null,
      imageUrl: null,
      description: null,
      websites: [],
      twitterHandle: null,
      telegramHandle: null,
      discordUrl: null,
      observedAt: NOW,
    };
    const usdtSupply: CoinSupplyBreakdownData = {
      id: "tether",
      symbol: "USDT",
      name: "Tether USD",
      circulatingSupply: 96_900_000_000,
      totalSupply: 100_000_000_000,
      outstandingSupply: 100_000_000_000,
      nonCirculatingSupply: 3_100_000_000,
      lastUpdated: "2026-12-15T10:00:00Z",
      wallets: [],
      observedAt: NOW,
    };
    const route = createPortfolioRiskRoute({
      clock,
      tokens: [usdtToken],
      loadPortfolio: async () => ({
        wallet: OWNER,
        totalUsd: 2.49,
        holdings: [holding(usdtToken, 2.49)],
        unpricedCount: 0,
        recentOrders: [],
        fetchedAt: NOW,
      }),
      coingecko: {
        coinSupplyBreakdown: async () => ({ ok: true, value: usdtSupply }),
        solanaTokenInfo: { load: async () => ({ ok: true, value: usdtInfo }) },
      },
      fetch: async () => new Response("not found", { status: 404 }),
    });
    const app = routeHarness([route], { clock, log: captureLog(), timers: fakeTimers(clock) });
    const res = await app.fetch(`/api/v1/account/risk?wallet=${OWNER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PortfolioRiskResponse;
    expect(body.summary.authorityRiskCount).toBe(0);
    expect(body.holdings[0]?.regulatedIssuer).toBe(true);
    expect(body.holdings[0]?.severity).toBe("low");
    expect(body.holdings[0]?.flags).toEqual([]);
  });
});
