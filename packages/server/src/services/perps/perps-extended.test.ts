import { lamports, unixMs } from "@upb/core/model/amount";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import type { AccountInfo, Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createPerpsAccountLoader } from "./account";
import { validatePerpsOrder } from "./guardrails";
import { decodeJupiterPerpsAccounts, JUPITER_ONCHAIN_ACCOUNTS } from "./jupiter-onchain";
import { createPerpsOrderbookLoader, normalizeBookSymbol } from "./orderbook";
import { parsePhoenixMarkets } from "./parse";
import { createPerpsRoutes } from "./routes";
import { createPerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_797_000_000_000);
const WALLET = testKeypair().wallet;

function makeCustodyAccount(opts: {
  address: Address;
  decimals: number;
  owned: bigint;
  locked: bigint;
  incBps: bigint;
}): AccountInfo {
  const data = new Uint8Array(1050);
  const view = new DataView(data.buffer);
  data[104] = opts.decimals;
  data[202] = 1; // allowIncreasePosition
  view.setBigUint64(222, opts.owned, true);
  view.setBigUint64(230, opts.locked, true);
  view.setBigUint64(296, opts.incBps, true);
  view.setBigUint64(352, 1000n, true); // minRate 10%
  view.setBigUint64(360, 15000n, true); // maxRate 150%
  view.setBigUint64(368, 3500n, true); // targetRate 35%
  view.setBigUint64(376, 800_000_000n, true); // targetUtil 80%
  return {
    address: opts.address,
    owner: opts.address,
    lamports: lamports(1n),
    executable: false,
    data,
    space: BigInt(data.length),
  };
}

function makeDovesAccount(address: Address, priceRaw: bigint, expo = -8): AccountInfo {
  const data = new Uint8Array(200);
  const disc = Buffer.from("70f98bd9d7d0f936", "hex");
  data.set(disc, 0);
  const view = new DataView(data.buffer);
  view.setBigUint64(168, priceRaw, true);
  view.setInt8(176, expo);
  view.setBigInt64(177, 1797000000n, true);
  return {
    address,
    owner: address,
    lamports: lamports(1n),
    executable: false,
    data,
    space: BigInt(data.length),
  };
}

describe("perps live feeds, orderbook, and account routes", () => {
  it("parses live Phoenix /markets joined with /markets/stats/latest and scales maintenance margin", () => {
    const marketsBody = [
      {
        symbol: "SOL",
        marketStatus: "active",
        takerFee: 0.00035,
        leverageTiers: [{ maxLeverage: 25, maxSizeBaseLots: 1000000 }],
        riskFactors: { maintenanceBps: 5000 }, // 50% of 4% initial = 2% (200 bps)
        statsSnapshot: { openInterestBaseLots: "8000000" },
      },
      {
        symbol: "kBONK",
        marketStatus: "active",
        takerFee: 0.00035,
        leverageTiers: [{ maxLeverage: 10, maxSizeBaseLots: 1000000 }],
        riskFactors: { maintenanceBps: 5000 }, // 50% of 10% initial = 5% (500 bps)
        statsSnapshot: {},
      },
    ];
    const statsBody = {
      markets: [
        {
          symbol: "SOL",
          mark_price: 56.4,
          oracle_price: 56.38,
          open_interest: 80_000,
          current_funding_rate: 0.00125, // 0.00125%/hr = 0.125 bps/hr
        },
        {
          symbol: "kBONK",
          mark_price: 0.00188,
          oracle_price: 0.00187,
          open_interest: 500_000_000,
          current_funding_rate: 0.001,
        },
      ],
    };

    const parsed = parsePhoenixMarkets(marketsBody, NOW, statsBody);
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "phoenix",
      markPriceUsd: "56.4",
      indexPriceUsd: "56.38",
      maxLeverage: 25,
      maintenanceMarginBps: 200,
      takerFeeBps: 3.5,
      fundingRateHourlyBps: 0.125,
      openInterestUsd: "4512000",
    });
    expect(parsed?.[1]).toMatchObject({
      symbol: "KBONK",
      maintenanceMarginBps: 500,
      fundingRateHourlyBps: 0.1,
    });
  });

  it("decodes Jupiter Perps on-chain Custody + Doves AG oracle accounts accurately", () => {
    const accounts: (AccountInfo | null)[] = [
      makeCustodyAccount({
        address: JUPITER_ONCHAIN_ACCOUNTS[0] as Address,
        decimals: 9,
        owned: 4_000_000_000_000_000n,
        locked: 400_000_000_000_000n, // 400,000 SOL
        incBps: 6n,
      }),
      makeCustodyAccount({
        address: JUPITER_ONCHAIN_ACCOUNTS[1] as Address,
        decimals: 8,
        owned: 300_000_000_000n,
        locked: 30_000_000_000n,
        incBps: 6n,
      }),
      makeCustodyAccount({
        address: JUPITER_ONCHAIN_ACCOUNTS[2] as Address,
        decimals: 8,
        owned: 100_000_000_000n,
        locked: 10_000_000_000n,
        incBps: 6n,
      }),
      makeCustodyAccount({
        address: JUPITER_ONCHAIN_ACCOUNTS[3] as Address,
        decimals: 6,
        owned: 100_000_000_000_000n,
        locked: 10_000_000_000_000n,
        incBps: 6n,
      }),
      makeDovesAccount(JUPITER_ONCHAIN_ACCOUNTS[4] as Address, 5_650_000_000n, -8), // $56.50
      makeDovesAccount(JUPITER_ONCHAIN_ACCOUNTS[5] as Address, 145_000_000_000n, -8), // $1450
      makeDovesAccount(JUPITER_ONCHAIN_ACCOUNTS[6] as Address, 4_700_000_000_000n, -8), // $47000
    ];

    const markets = decodeJupiterPerpsAccounts(accounts, NOW);
    expect(markets).toHaveLength(3);
    expect(markets?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "jupiter_perps",
      markPriceUsd: "56.5",
      indexPriceUsd: "56.5",
      openInterestUsd: "22600000",
      maxLeverage: 250,
      takerFeeBps: 6,
      maintenanceMarginBps: 20,
    });
    expect(markets?.[0]?.fundingRateHourlyBps).toBeGreaterThan(0);
  });

  it("consolidates live Pacifica + Phoenix L2 orderbooks on GET /api/v1/perps/book", async () => {
    expect(normalizeBookSymbol("bonk")).toBe("kBONK");
    expect(normalizeBookSymbol("cbBTC")).toBe("BTC");

    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.pacifica.fi/api/v1/book")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              s: "SOL",
              l: [[{ p: "56.40", a: "100", n: 2 }], [{ p: "56.42", a: "50", n: 1 }]],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("perp-api.phoenix.trade/v1/view/orderbook")) {
        return new Response(
          JSON.stringify({
            slot: 123,
            symbol: "SOL",
            bids: [
              [56.4, 25],
              [56.39, 40],
            ],
            asks: [[56.43, 60]],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const venues = createPerpsVenueRegistry({ fetchFn, clock });
    const orderbook = createPerpsOrderbookLoader({ fetchFn, clock });
    const routes = createPerpsRoutes({
      venues,
      orderbook,
      config: {
        perpsEnabled: true,
        allowedVenues: ["pacifica", "phoenix"],
        maxLeverage: 20,
        maxNotionalUsd: 50_000,
      },
    });
    const app = routeHarness(routes, { clock, log, timers });

    const res = await app.fetch("/api/v1/perps/book?symbol=SOL");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      symbol: string;
      mode: string;
      venue: string;
      bids: { price: number; size: number; total: number }[];
      asks: { price: number; size: number; total: number }[];
      midPrice: number;
      spreadBps: number;
    };
    expect(body.mode).toBe("l2");
    expect(body.venue).toBe("pacifica+phoenix");
    // Per-level venue attribution preserves Pacifica (100) + Phoenix (25) at 56.40 (cumulative 125)
    expect(body.bids[0]).toEqual({ price: 56.4, size: 100, total: 100, venue: "pacifica" });
    expect(body.bids[1]).toEqual({ price: 56.4, size: 25, total: 125, venue: "phoenix" });
    expect(body.bids[2]).toEqual({ price: 56.39, size: 40, total: 165, venue: "phoenix" });
    expect(body.asks[0]).toEqual({ price: 56.42, size: 50, total: 50, venue: "pacifica" });
    // Median of venue mids: (56.41 Pacifica + 56.415 Phoenix) / 2 = 56.4125
    expect(body.midPrice).toBe(56.4125);
    expect(body.spreadBps).toBeCloseTo(3.55, 1);

    // Invalid symbol rejected with 400
    expect((await app.fetch("/api/v1/perps/book?symbol=bad/sym")).status).toBe(400);
  });

  it("aggregates wallet perp positions on GET /api/v1/perps/account with on-curve check and partial-outage resilience", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/info/prices")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                symbol: "SOL",
                mark: "60",
                oracle: "60",
                funding: "0.00001",
                open_interest: "1000",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/info/fees")) {
        return new Response(
          JSON.stringify({ success: true, data: [{ level: 0, taker_fee_rate: "0.0004" }] }),
          { status: 200 },
        );
      }
      if (url.endsWith("/info")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [{ symbol: "SOL", max_leverage: 20, min_order_size: "10" }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/account?account=")) {
        return new Response(
          JSON.stringify({ success: true, data: { balance: "500.0", account_equity: "525.0" } }),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/positions?account=")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                symbol: "SOL",
                side: "bid",
                amount: "10",
                entry_price: "57.5",
                margin: "100",
                funding: "-0.5",
                isolated: true,
                liquidation_price: "48",
              },
            ],
          }),
          { status: 200 },
        );
      }
      // Simulate Phoenix outage while Pacifica succeeds
      if (url.includes("perp-api.phoenix.trade")) {
        return new Response("down", { status: 503 });
      }
      return new Response("not found", { status: 404 });
    };

    const venues = createPerpsVenueRegistry({ fetchFn, clock });
    const account = createPerpsAccountLoader({ fetchFn, clock, venues });
    const routes = createPerpsRoutes({
      venues,
      account,
      config: {
        perpsEnabled: true,
        allowedVenues: ["pacifica", "phoenix"],
        maxLeverage: 20,
        maxNotionalUsd: 50_000,
      },
    });
    const app = routeHarness(routes, { clock, log, timers });

    const okRes = await app.fetch(`/api/v1/perps/account?wallet=${WALLET}`);
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      wallet: string;
      totalCollateralUsd: string;
      totalUnrealizedPnlUsd: string;
      positions: { venue: string; symbol: string; side: string; unrealizedPnlUsd: string }[];
      venues: { venue: string; ok: boolean }[];
    };
    expect(body.wallet).toBe(WALLET);
    // Uses Pacifica `balance` (collateral excluding uPnL) so prime equity doesn't double-count uPnL.
    expect(body.totalCollateralUsd).toBe("500");
    expect(body.totalUnrealizedPnlUsd).toBe("25"); // 10 SOL * (60 - 57.5)
    expect(body.positions).toHaveLength(1);
    expect(body.positions[0]).toMatchObject({
      venue: "pacifica",
      symbol: "SOL",
      side: "long",
      unrealizedPnlUsd: "25",
    });
    expect(body.venues).toEqual([
      {
        venue: "pacifica",
        ok: true,
        initialized: true,
        collateralUsd: "500",
        unrealizedPnlUsd: "25",
        positionCount: 1,
      },
      { venue: "phoenix", ok: false, reason: "unreachable" },
      {
        venue: "bulk",
        ok: true,
        initialized: false,
        collateralUsd: "0",
        unrealizedPnlUsd: "0",
        positionCount: 0,
      },
    ]);

    // Rejects off-curve PDA address
    const pda = await deriveAta(
      WALLET as string as Address,
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Address,
      TOKEN_PROGRAM,
    );
    expect((await app.fetch(`/api/v1/perps/account?wallet=${pda}`)).status).toBe(400);
    expect((await app.fetch("/api/v1/perps/account?wallet=bad")).status).toBe(400);
  });

  it("enforces venue-native minLeverage, leverageStep, and uncapped maxLeverage when config cap is null", () => {
    const baseMarket = {
      symbol: "SOL",
      venue: "jupiter_perps" as const,
      markPriceUsd: "100",
      indexPriceUsd: "100",
      fundingRateHourlyBps: 0.1,
      openInterestUsd: "10000000",
      maxLeverage: 250,
      minLeverage: 1.1,
      leverageStep: 0.01,
      minNotionalUsd: "10",
      takerFeeBps: 6,
      maintenanceMarginBps: 20,
      observedAt: NOW,
      source: { venue: "jupiter_perps" as const, endpoint: "test" },
    };
    const uncapped = {
      perpsEnabled: true,
      allowedVenues: ["jupiter_perps", "pacifica"] as const,
      maxLeverage: null,
      maxNotionalUsd: 50_000,
    };
    const input = { symbol: "SOL", side: "long" as const, collateralUsd: "100", leverage: 1.25 };
    expect(validatePerpsOrder(input, baseMarket, uncapped, NOW)).toMatchObject({ ok: true });
    expect(
      validatePerpsOrder(
        { ...input, collateralUsd: "25", leverage: 100 },
        baseMarket,
        uncapped,
        NOW,
      ),
    ).toMatchObject({ ok: true });
    expect(
      validatePerpsOrder({ ...input, leverage: 1.05 }, baseMarket, uncapped, NOW),
    ).toMatchObject({ ok: false, code: "invalid_leverage" });
    expect(
      validatePerpsOrder(
        input,
        { ...baseMarket, venue: "pacifica", minLeverage: 1, leverageStep: 1, maxLeverage: 50 },
        uncapped,
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "invalid_leverage" });
  });
});
