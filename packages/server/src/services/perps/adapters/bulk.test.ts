import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { validatePerpsOrder } from "../guardrails";
import { createPerpsOrderbookLoader } from "../orderbook";
import { createPerpsVenueRegistry } from "../venues";
import {
  BULK_BASE_URL,
  bulkBookSymbol,
  loadBulkMarkets,
  parseBulkBook,
  parseBulkMarkets,
} from "./bulk";
import { loadBulkAccount, parseBulkAccount } from "./bulk-account";

const NOW = 1_797_344_852_000 as UnixMs;

const EXCHANGE_INFO_SAMPLE = [
  {
    symbol: "SOL-USD",
    baseAsset: "SOL",
    quoteAsset: "USD",
    status: "TRADING",
    tickSize: 0.001,
    sizeIncrement: 0.00000001,
    minNotional: 50,
    maxLeverage: 20,
  },
  {
    symbol: "BTC-USD",
    baseAsset: "BTC",
    quoteAsset: "USD",
    status: "TRADING",
    tickSize: 0.1,
    sizeIncrement: 0.00000001,
    minNotional: 50,
    maxLeverage: 40,
  },
  {
    symbol: "AAVE-USD",
    baseAsset: "AAVE",
    quoteAsset: "USD",
    status: "CLOSED",
    minNotional: 50,
    maxLeverage: 10,
  },
];

const TICKERS_SAMPLE = new Map<string, unknown>([
  [
    "SOL-USD",
    {
      symbol: "SOL-USD",
      markPrice: 55.7835,
      oraclePrice: 55.7941,
      openInterest: 9197.93,
      fundingRate: 0.0000125,
    },
  ],
  [
    "BTC-USD",
    {
      symbol: "BTC-USD",
      markPrice: 45128.5,
      oraclePrice: 45130.0,
      openInterest: 120.5,
      fundingRate: -0.00002,
    },
  ],
]);

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("bulk.trade perps markets, l2book, and account parser", () => {
  it("parses active TRADING markets, skips CLOSED markets, and normalizes funding & OI", () => {
    expect(BULK_BASE_URL).toBe("https://mainnet-api1.bulk.trade/api/v1");
    const markets = parseBulkMarkets(EXCHANGE_INFO_SAMPLE, TICKERS_SAMPLE, NOW);
    expect(markets).toHaveLength(2);

    const sol = markets?.find((m) => m.symbol === "SOL");
    expect(sol).toMatchObject({
      symbol: "SOL",
      venue: "bulk",
      markPriceUsd: "55.7835",
      indexPriceUsd: "55.7941",
      fundingRateHourlyBps: 0.125,
      maxLeverage: 20,
      minNotionalUsd: "50",
      takerFeeBps: 3.5,
      maintenanceMarginBps: 250,
      observedAt: NOW,
      source: { venue: "bulk", endpoint: "bulk /exchangeInfo + /ticker" },
    });
    expect(sol?.openInterestUsd).toBe("513092.728155");

    const btc = markets?.find((m) => m.symbol === "BTC");
    expect(btc?.fundingRateHourlyBps).toBe(-0.2);
    expect(btc?.maxLeverage).toBe(40);
    expect(btc?.maintenanceMarginBps).toBe(125);
  });

  it("fails closed on malformed payloads or missing tickers", () => {
    expect(parseBulkMarkets(null, TICKERS_SAMPLE, NOW)).toBeNull();
    expect(parseBulkMarkets({}, TICKERS_SAMPLE, NOW)).toBeNull();
    expect(parseBulkMarkets(EXCHANGE_INFO_SAMPLE, new Map(), NOW)).toBeNull();
    expect(
      parseBulkMarkets(
        EXCHANGE_INFO_SAMPLE,
        new Map([["SOL-USD", { markPrice: 0, oraclePrice: 55 }]]),
        NOW,
      ),
    ).toBeNull();
  });

  it("maps canonical book symbols and parses Bulk L2 snapshots", () => {
    expect(bulkBookSymbol("SOL")).toBe("SOL-USD");
    expect(bulkBookSymbol("SP500")).toBe("US500-USD");
    expect(bulkBookSymbol("btc-perp")).toBe("BTC-USD");

    const book = parseBulkBook({
      updateType: "snapshot",
      symbol: "SOL-USD",
      levels: [
        [
          { px: 55.75, sz: 100, n: 2 },
          { px: 55.76, sz: 250.5, n: 4 },
        ],
        [
          { px: 55.78, sz: 400, n: 3 },
          { px: 55.77, sz: 120, n: 1 },
        ],
      ],
    });
    expect(book).toEqual({
      bids: [
        { price: 55.76, size: 250.5 },
        { price: 55.75, size: 100 },
      ],
      asks: [
        { price: 55.77, size: 120 },
        { price: 55.78, size: 400 },
      ],
    });
    expect(parseBulkBook({ levels: [[], []] })).toBeNull();
    expect(parseBulkBook(null)).toBeNull();
  });

  it("parses keyless fullAccount snapshots with long, short, and isolated positions", () => {
    const parsed = parseBulkAccount(
      [
        {
          fullAccount: {
            kind: "MasterEOA",
            margin: { totalMargin: 1250.5, unrealizedPnl: 42.25 },
            positions: [
              {
                symbol: "SOL-USD",
                size: 10,
                price: 55.0,
                fairPrice: 58.0,
                notional: 580.0,
                unrealizedPnl: 30.0,
                leverage: 5,
                liquidationPrice: 44.5,
                iso: false,
              },
              {
                symbol: "BTC-USD",
                size: -0.05,
                price: 46000,
                notional: 2250,
                unrealizedPnl: 12.25,
                leverage: 10,
                iso: true,
              },
            ],
          },
        },
      ],
      new Map([["BTC", "45755"]]),
    );

    expect(parsed?.status).toEqual({
      venue: "bulk",
      ok: true,
      initialized: true,
      collateralUsd: "1250.5",
      unrealizedPnlUsd: "42.25",
      positionCount: 2,
    });
    expect(parsed?.positions).toHaveLength(2);
    expect(parsed?.positions[0]).toMatchObject({
      venue: "bulk",
      symbol: "SOL",
      side: "long",
      sizeBase: "10",
      entryPriceUsd: "55",
      markPriceUsd: "58",
      collateralUsd: "116",
      unrealizedPnlUsd: "30",
      liquidationPriceUsd: "44.5",
      isolated: false,
    });
    expect(parsed?.positions[1]).toMatchObject({
      venue: "bulk",
      symbol: "BTC",
      side: "short",
      sizeBase: "0.05",
      markPriceUsd: "45755",
      isolated: true,
    });
    expect(parseBulkAccount([], new Map())).toBeNull();
    expect(parseBulkAccount({}, new Map())).toBeNull();
  });
});

describe("bulk.trade loader, registry, orderbook, and account integration", () => {
  it("loads markets with SWR cache, integrates guardrails, and handles upstream errors", async () => {
    const urls: string[] = [];
    const fetchFn: FetchFn = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/exchangeInfo")) return jsonRes(EXCHANGE_INFO_SAMPLE);
      if (url.endsWith("/ticker/SOL-USD")) return jsonRes(TICKERS_SAMPLE.get("SOL-USD"));
      if (url.endsWith("/ticker/BTC-USD")) return jsonRes(TICKERS_SAMPLE.get("BTC-USD"));
      return new Response("not found", { status: 404 });
    };

    const registry = createPerpsVenueRegistry({
      fetchFn,
      clock: fixedClock(NOW),
      bulkBaseUrl: "https://bulk.example.test///",
    });
    const first = await registry.fetchVenue("bulk", new AbortController().signal);
    const second = await registry.fetchVenue("bulk", new AbortController().signal);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(urls).toHaveLength(3);

    const sol = first.ok ? first.markets.find((m) => m.symbol === "SOL") : undefined;
    expect(sol).toBeDefined();
    if (sol) {
      const preview = validatePerpsOrder(
        { symbol: "SOL", side: "long", collateralUsd: "200", leverage: 5, venue: "bulk" },
        sol,
        { perpsEnabled: true, allowedVenues: ["bulk"], maxLeverage: null, maxNotionalUsd: 100_000 },
        NOW,
      );
      expect(preview.ok).toBe(true);
      if (preview.ok) expect(preview.preview.venue).toBe("bulk");
    }

    const rateLimited = await loadBulkMarkets({
      fetchFn: async () => new Response("slow down", { status: 429 }),
      now: NOW,
      signal: new AbortController().signal,
    });
    expect(rateLimited).toEqual({ ok: false, venue: "bulk", reason: "rate_limited" });

    const netErr = await loadBulkMarkets({
      fetchFn: async () => {
        throw new Error("boom");
      },
      now: NOW,
      signal: new AbortController().signal,
    });
    expect(netErr).toEqual({ ok: false, venue: "bulk", reason: "unreachable" });
  });

  it("loads Bulk L2 orderbooks and keyless account snapshots", async () => {
    const bookLoader = createPerpsOrderbookLoader({
      clock: fixedClock(NOW),
      bulkBaseUrl: "https://bulk.example.test",
      fetchFn: async (input) => {
        expect(String(input)).toBe("https://bulk.example.test/l2book?type=l2book&coin=SOL-USD");
        return jsonRes({
          levels: [[{ px: 55.5, sz: 20 }], [{ px: 55.6, sz: 15 }]],
        });
      },
    });
    const book = await bookLoader.load("SOL", "bulk");
    expect(book.venue).toBe("bulk");
    expect(book.midPrice).toBe(55.55);

    const acc404 = await loadBulkAccount({
      fetchFn: async () => new Response("", { status: 404 }),
      wallet: "11111111111111111111111111111111",
      signal: new AbortController().signal,
      markBySymbol: new Map(),
    });
    expect(acc404.status).toEqual({
      venue: "bulk",
      ok: true,
      initialized: false,
      collateralUsd: "0",
      unrealizedPnlUsd: "0",
      positionCount: 0,
    });
  });
});
