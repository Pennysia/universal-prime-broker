import { mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import { TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import { describeSponsorship } from "@upb/solana/tx/gasless/privy-sponsor";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, routeHarness } from "../../http/testing";
import type { PortfolioView } from "./portfolio";
import {
  createPrimeAccountRoute,
  PRIME_ACCOUNT_PATH,
  type PrimeAccountResponse,
  type PrimeCapabilities,
  type PrimePerpsAccountSnapshot,
} from "./prime";

const NOW = unixMs(1_760_000_000_000);
const USER = testKeypair(91).wallet;
const FEE_PAYER = testKeypair(92).wallet;
const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

function samplePortfolio(owner: Wallet, totalUsd: number | null = 1250.5): PortfolioView {
  return {
    wallet: owner,
    totalUsd,
    holdings: [
      {
        mint: WSOL_MINT,
        symbol: "SOL",
        name: "Solana",
        decimals: 9,
        native: true,
        raw: raw(10_000_000_000n),
        priceUsd: totalUsd === null ? null : 125.05,
        change24hPct: totalUsd === null ? null : 2.5,
        priceSource: totalUsd === null ? null : "coingecko",
        priceObservedAt: totalUsd === null ? null : NOW,
        priceAgeMs: totalUsd === null ? null : 0,
        priceReason: totalUsd === null ? "no_price" : null,
        valueUsd: totalUsd,
      },
    ],
    unpricedCount: totalUsd === null ? 1 : 0,
    recentOrders: [],
    fetchedAt: NOW,
  };
}

function samplePerps(owner: Wallet, upnl = "-42.15"): PrimePerpsAccountSnapshot {
  return {
    wallet: owner,
    totalCollateralUsd: "500",
    totalUnrealizedPnlUsd: upnl,
    positions: [
      {
        venue: "pacifica",
        symbol: "SOL",
        side: "long",
        sizeBase: "10",
        entryPriceUsd: "130",
        markPriceUsd: "125.785",
        collateralUsd: "500",
        unrealizedPnlUsd: upnl,
        fundingUsd: "-0.12",
        liquidationPriceUsd: "80",
        isolated: true,
      },
    ],
    venues: [
      {
        venue: "pacifica",
        ok: true,
        initialized: true,
        collateralUsd: "500",
        unrealizedPnlUsd: upnl,
        positionCount: 1,
      },
    ],
    observedAt: NOW,
  };
}

function makeCapabilities(
  sponsorship = describeSponsorship({
    enabled: true,
    privySponsorEnabled: true,
    feePayerAddress: null,
    privyFeePayerAddress: FEE_PAYER,
    dailyLamports: 10_000_000n,
    perWalletDailyLamports: 500_000n,
  }),
): PrimeCapabilities {
  return {
    spotSourcesEnabled: 5,
    spotSourcesTotal: 6,
    perpsVenuesTotal: 7,
    intentSolversCount: 4,
    sponsorship,
  };
}

describe("GET /api/v1/account/prime", () => {
  it("aggregates Spot + Perps with exact decimal equity (including negative uPnL)", async () => {
    const clock = fixedClock(NOW);
    const app = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async (owner) => samplePortfolio(owner, 1250.5),
          perpsAccount: { load: async (w) => samplePerps(w as Wallet, "-42.15") },
          capabilities: makeCapabilities(),
        }),
      ],
      { clock, log: captureLog(), timers: fakeTimers(clock) },
    );

    const res = await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as PrimeAccountResponse;

    expect(body.wallet).toBe(USER);
    expect(body.observedAt).toBe(NOW);
    expect(body.spot).toMatchObject({ ok: true, totalUsd: "1250.5", holdingCount: 1 });
    expect(body.perps).toMatchObject({
      ok: true,
      totalCollateralUsd: "500",
      totalUnrealizedPnlUsd: "-42.15",
      positionCount: 1,
    });
    // 1250.5 + 500 + (-42.15) = 1708.35 exact decimal sum
    expect(body.unified.totalEquityUsd).toBe("1708.35");
    expect(body.capabilities).toEqual({
      spotSourcesEnabled: 5,
      spotSourcesTotal: 6,
      perpsVenuesTotal: 7,
      intentSolversCount: 4,
      sponsorship: {
        mode: "privy",
        enabled: true,
        feePayer: FEE_PAYER,
        dailyCapLamports: "10000000",
        perWalletCapLamports: "500000",
      },
    });
  });

  it("fails closed with totalEquityUsd: null on partial Spot or Perps failure or unpriced holdings", async () => {
    const clock = fixedClock(NOW);
    const harnessOpts = { clock, log: captureLog(), timers: fakeTimers(clock) };

    const noPerpsApp = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async (owner) => samplePortfolio(owner, 500),
          perpsAccount: { load: async () => null },
          capabilities: makeCapabilities(),
        }),
      ],
      harnessOpts,
    );
    const noPerps = (await (
      await noPerpsApp.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`)
    ).json()) as PrimeAccountResponse;
    expect(noPerps.spot.ok).toBe(true);
    expect(noPerps.perps).toMatchObject({ ok: false, totalCollateralUsd: null, positionCount: 0 });
    expect(noPerps.unified.totalEquityUsd).toBeNull();

    const noSpotApp = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async () => {
            throw new Error("rpc_down");
          },
          perpsAccount: { load: async (w) => samplePerps(w as Wallet, "10.25") },
          capabilities: makeCapabilities(),
        }),
      ],
      harnessOpts,
    );
    const noSpot = (await (
      await noSpotApp.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`)
    ).json()) as PrimeAccountResponse;
    expect(noSpot.spot).toMatchObject({ ok: false, totalUsd: null, holdingCount: 0 });
    expect(noSpot.perps.ok).toBe(true);
    expect(noSpot.unified.totalEquityUsd).toBeNull();

    const unpricedSpotApp = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async (owner) => samplePortfolio(owner, null),
          perpsAccount: { load: async (w) => samplePerps(w as Wallet, "0") },
          capabilities: makeCapabilities(),
        }),
      ],
      harnessOpts,
    );
    const unpriced = (await (
      await unpricedSpotApp.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`)
    ).json()) as PrimeAccountResponse;
    expect(unpriced.spot).toMatchObject({ ok: true, totalUsd: null, holdingCount: 1 });
    expect(unpriced.perps.ok).toBe(true);
    expect(unpriced.unified.totalEquityUsd).toBeNull();
  });

  it("rejects missing, malformed, and off-curve PDA wallets with 400", async () => {
    const clock = fixedClock(NOW);
    const app = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async (owner) => samplePortfolio(owner),
          perpsAccount: null,
          capabilities: makeCapabilities(),
        }),
      ],
      { clock, log: captureLog(), timers: fakeTimers(clock) },
    );

    const missing = await app.fetch(PRIME_ACCOUNT_PATH);
    expect(missing.status).toBe(400);
    expect(await errorCode(missing)).toBe("bad_request");

    const malformed = await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=not-a-pubkey`);
    expect(malformed.status).toBe(400);
    expect(await errorCode(malformed)).toBe("bad_request");

    const offCurveAta = await deriveAta(USER as never, USDC_MINT, TOKEN_PROGRAM);
    const pdaRes = await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${offCurveAta}`);
    expect(pdaRes.status).toBe(400);
    expect(await errorCode(pdaRes)).toBe("bad_request");

    const extraParam = await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}&extra=1`);
    expect(extraParam.status).toBe(400);
    expect(await errorCode(extraParam)).toBe("bad_request");
  });

  it("reports kora and none sponsorship modes via dynamic capabilities getter", async () => {
    const clock = fixedClock(NOW);
    let current = makeCapabilities(
      describeSponsorship({
        enabled: true,
        privySponsorEnabled: false,
        feePayerAddress: FEE_PAYER,
        privyFeePayerAddress: null,
        dailyLamports: 1_000_000n,
        perWalletDailyLamports: 100_000n,
      }),
    );
    const app = routeHarness(
      [
        createPrimeAccountRoute({
          clock,
          loadPortfolio: async (owner) => samplePortfolio(owner, 0),
          perpsAccount: { load: async (w) => samplePerps(w as Wallet, "0") },
          capabilities: () => current,
        }),
      ],
      { clock, log: captureLog(), timers: fakeTimers(clock) },
    );

    const koraBody = (await (
      await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`)
    ).json()) as PrimeAccountResponse;
    expect(koraBody.capabilities.sponsorship.mode).toBe("kora");
    expect(koraBody.capabilities.sponsorship.enabled).toBe(true);
    expect(koraBody.unified.totalEquityUsd).toBe("500");

    current = makeCapabilities(
      describeSponsorship({
        enabled: false,
        privySponsorEnabled: false,
        feePayerAddress: null,
        privyFeePayerAddress: null,
        dailyLamports: null,
        perWalletDailyLamports: null,
      }),
    );
    const noneBody = (await (
      await app.fetch(`${PRIME_ACCOUNT_PATH}?wallet=${USER}`)
    ).json()) as PrimeAccountResponse;
    expect(noneBody.capabilities.sponsorship).toEqual({
      mode: "none",
      enabled: false,
      feePayer: null,
      dailyCapLamports: null,
      perWalletCapLamports: null,
    });
  });
});
