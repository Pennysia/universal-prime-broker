import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  bulletBookSymbol,
  imperialBookSymbol,
  loadBulletMarkets,
  loadImperialMarkets,
  loadVelocityMarkets,
  parseBulletBook,
  parseImperialBook,
  parseVelocityBook,
  velocityBookSymbol,
} from "./adapters/solana-clobs";
import { applyLiveL2ToMarket, consolidateBooks, walkL2BookForNotional } from "./book-merge";
import { createPerpsOrderbookLoader } from "./orderbook";
import type { PerpsMarket } from "./types";

const NOW = unixMs(1_797_450_000_000);

describe("Solana CLOB perps adapters (Bullet, Imperial, Velocity)", () => {
  it("parses real Bullet, Imperial, and Velocity L2 books and fails closed on halted/unreachable", () => {
    expect(bulletBookSymbol("SOL")).toBe("SOL-USD");
    expect(imperialBookSymbol("sol")).toBe("SOL");
    expect(velocityBookSymbol("SOL")).toBe("SOL-PERP");

    const bul = parseBulletBook({
      bids: [["54.07", "50.5"]],
      asks: [["54.08", "40.2"]],
    });
    expect(bul?.bids[0]).toEqual({ price: 54.07, size: 50.5 });

    const imp = parseImperialBook({
      venueReachable: true,
      halt: { halted: false },
      bids: [{ price: 54.09, size: 100 }],
      asks: [{ price: 54.1, size: 80 }],
    });
    expect(imp?.asks[0]).toEqual({ price: 54.1, size: 80 });
    expect(
      parseImperialBook({ venueReachable: false, bids: [{ price: 54, size: 10 }], asks: [] }),
    ).toBeNull();
    expect(
      parseImperialBook({
        venueReachable: true,
        halt: { halted: true },
        bids: [{ price: 54, size: 10 }],
        asks: [],
      }),
    ).toBeNull();

    const vel = parseVelocityBook({
      bids: [{ price: "54036000", size: "4620000000" }],
      asks: [{ price: "54050000", size: "3000000000" }],
    });
    expect(vel?.bids[0]).toEqual({ price: 54.036, size: 4.62 });
    expect(vel?.asks[0]).toEqual({ price: 54.05, size: 3 });
  });

  it("loads Bullet, Velocity, and Imperial live market schemas cleanly", async () => {
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/fapi/v1/exchangeInfo")) {
        return new Response(
          JSON.stringify({
            symbols: [
              {
                symbol: "SOL-USD",
                baseAsset: "SOL",
                status: "TRADING",
                takerFeeBps: ["0"],
                filters: [{ filterType: "LOT_SIZE", stepSize: "0.01" }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/fapi/v1/premiumIndex")) {
        return new Response(
          JSON.stringify([
            {
              symbol: "SOL-USD",
              markPrice: "54.08",
              indexPrice: "54.10",
              lastFundingRate: "0.0001",
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("/stats/markets")) {
        return new Response(
          JSON.stringify({
            markets: [
              {
                symbol: "SOL-PERP",
                marketType: "perp",
                baseAsset: "SOL",
                markPrice: "54.06",
                oraclePrice: "54.07",
                limits: { leverage: { max: 20 } },
                fees: { taker: 0.0002 },
                fundingRate24h: "0.00125",
                openInterest: { long: "100", short: "-90" },
              },
              {
                symbol: "BTC-PERP",
                marketType: "perp",
                status: "reduceOnly",
                baseAsset: "BTC",
                markPrice: "65000",
                oraclePrice: "65000",
                limits: { leverage: { max: 20 } },
                fees: { taker: 0.0002 },
                fundingRate24h: "0.00125",
                openInterest: { long: "1", short: "0" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/armada/orderbook?asset=SOL")) {
        return new Response(
          JSON.stringify({
            venueReachable: true,
            halt: { halted: false },
            mid: 54.1,
            stats: { markPrice: 54.1, indexPrice: 54.12, fundingRate1hPct: 0.0002 },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const sig = new AbortController().signal;
    const bul = await loadBulletMarkets({
      fetchFn,
      now: NOW,
      signal: sig,
      baseUrl: "https://bul.test",
    });
    expect(bul.ok && bul.markets[0]).toMatchObject({
      symbol: "SOL",
      venue: "bullet",
      takerFeeBps: 0,
      fundingRateHourlyBps: 0.125,
    });

    const vel = await loadVelocityMarkets({
      fetchFn,
      now: NOW,
      signal: sig,
      dataBaseUrl: "https://vel.test",
    });
    expect(vel.ok && vel.markets).toHaveLength(1);
    expect(vel.ok && vel.markets[0]).toMatchObject({
      symbol: "SOL",
      venue: "velocity",
      takerFeeBps: 2,
      maxLeverage: 20,
      fundingRateHourlyBps: 0.125,
    });

    const imp = await loadImperialMarkets({
      fetchFn,
      now: NOW,
      signal: sig,
      baseUrl: "https://imp.test",
    });
    expect(imp.ok && imp.markets[0]).toMatchObject({
      symbol: "SOL",
      venue: "imperial",
      fundingRateHourlyBps: 0.02,
    });
  });
});

describe("Unified L2 book consolidation, crossed arb detection & real L2 depth walking", () => {
  it("preserves per-level venue attribution, detects crossed spread + fee-adjusted arb edge, and uses median mid", () => {
    const book = consolidateBooks(
      "SOL",
      [
        {
          venue: "bullet", // 0 bps taker
          book: { bids: [{ price: 100.0, size: 10 }], asks: [{ price: 100.05, size: 10 }] },
          latencyMs: 120,
        },
        {
          venue: "phoenix", // 2 bps taker
          book: { bids: [{ price: 100.2, size: 15 }], asks: [{ price: 100.25, size: 15 }] },
          latencyMs: 95,
        },
      ],
      NOW,
    );
    expect(book.crossed).toBe(true);
    expect(book.spreadBps).toBeLessThan(0);
    // Median of venue mids: (100.025 + 100.225) / 2 = 100.125
    expect(book.midPrice).toBeCloseTo(100.125, 3);
    // Eff bid on phoenix: 100.2 * (1 - 0.0002) = 100.17996 > eff ask on bullet (100.05) -> positive arb!
    expect(book.arbEdgeBps).toBeGreaterThan(10);
    expect(book.bids[0]?.venue).toBe("phoenix");
    expect(book.asks[0]?.venue).toBe("bullet");
    expect(book.venueStats).toHaveLength(2);
  });

  it("walks real resting L2 asks/bids for size-aware VWAP and fails closed when depth is insufficient", () => {
    const l2 = {
      bids: [
        { price: 100, size: 10 }, // $1,000
        { price: 99, size: 10 }, // $990
      ],
      asks: [
        { price: 100, size: 10 }, // $1,000
        { price: 102, size: 10 }, // $1,020
      ],
    };
    // $1,510 long fills 10 @ 100 ($1,000) + 5 @ 102 ($510) -> 15 base -> VWAP = 100.6667
    const longWalk = walkL2BookForNotional(l2, "long", 1_510);
    expect(longWalk?.vwapPriceUsd).toBeCloseTo(100.6667, 3);
    expect(longWalk?.impactBps).toBeCloseTo(66.67, 1);

    // Notional larger than total book ($5,000 > $2,020) returns null (never synthesizes depth).
    expect(walkL2BookForNotional(l2, "long", 5_000)).toBeNull();

    const baseMarket: PerpsMarket = {
      symbol: "SOL",
      venue: "bullet",
      markPriceUsd: "100",
      indexPriceUsd: "100",
      fundingRateHourlyBps: 0.1,
      openInterestUsd: null,
      maxLeverage: 20,
      minNotionalUsd: "5",
      takerFeeBps: 0,
      maintenanceMarginBps: 250,
      observedAt: NOW,
      source: { venue: "bullet", endpoint: "test" },
    };
    const overlaid = applyLiveL2ToMarket(baseMarket, "long", 1_510, { book: l2, observedAt: NOW });
    expect(Number(overlaid.market.markPriceUsd)).toBeCloseTo(100.6667, 3);
    expect(overlaid.impactBps).toBeCloseTo(66.67, 1);
  });

  it("serves stale-tagged last-healthy fallback on transient venue failure", async () => {
    const clock = fixedClock(NOW);
    let fail = false;
    const loader = createPerpsOrderbookLoader({
      clock,
      bulletBaseUrl: "https://bul.test",
      fetchFn: async () =>
        fail
          ? new Response("err", { status: 503 })
          : new Response(JSON.stringify({ bids: [["54.0", "10"]], asks: [["54.1", "10"]] }), {
              status: 200,
            }),
    });
    const okBook = await loader.load("SOL", "bullet");
    expect(okBook.venueStats?.[0]?.stale).toBe(false);
    fail = true;
    clock.advance(5_000);
    const staleBook = await loader.load("SOL", "bullet");
    expect(staleBook.bids[0]?.price).toBe(54);
    expect(staleBook.venueStats?.[0]?.stale).toBe(true);
  });
});
