import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { validatePerpsOrder } from "../guardrails";
import { createPerpsOrderbookLoader } from "../orderbook";
import { createPerpsVenueRegistry } from "../venues";
import {
  BACKPACK_BASE_URL,
  backpackBookSymbol,
  loadBackpackMarkets,
  parseBackpackBook,
  parseBackpackMarkets,
} from "./backpack";

const NOW = 1_797_344_870_000 as UnixMs;

const MARKETS_SAMPLE = [
  {
    symbol: "SOL_USDC_PERP",
    baseSymbol: "SOL",
    quoteSymbol: "USDC",
    marketType: "PERP",
    orderBookState: "Open",
    visible: true,
    fundingInterval: 3_600_000,
    imfFunction: { base: "0.02", factor: "0.000075", type: "sqrt" },
    mmfFunction: { base: "0.0135", factor: "0.0000375", type: "sqrt" },
    filters: { quantity: { stepSize: "0.01" } },
  },
  {
    symbol: "NVDA.US_USDC_PERP",
    baseSymbol: "NVDA.US",
    quoteSymbol: "USDC",
    marketType: "PERP",
    orderBookState: "Open",
    visible: true,
    fundingInterval: 3_600_000,
    imfFunction: { base: "0.1" },
    mmfFunction: { base: "0.05" },
  },
  {
    symbol: "SOL_USDC",
    baseSymbol: "SOL",
    quoteSymbol: "USDC",
    marketType: "SPOT",
    orderBookState: "Open",
    visible: true,
  },
  {
    symbol: "CLOSED_USDC_PERP",
    baseSymbol: "CLOSED",
    quoteSymbol: "USDC",
    marketType: "PERP",
    orderBookState: "Closed",
    visible: true,
  },
];

const MARK_PRICES_SAMPLE = [
  {
    symbol: "SOL_USDC_PERP",
    markPrice: "55.75",
    indexPrice: "55.76",
    fundingRate: "0.0000125",
  },
  {
    symbol: "NVDA.US_USDC_PERP",
    markPrice: "132.50",
    indexPrice: "132.48",
    fundingRate: "-0.00001",
  },
];

const OPEN_INTEREST_SAMPLE = [
  { symbol: "SOL_USDC_PERP", openInterest: "89473.22" },
  { symbol: "NVDA.US_USDC_PERP", openInterest: "3674.26" },
];

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("backpack perps market & orderbook parser", () => {
  it("parses open PERP markets, skips SPOT/Closed, and normalizes .US equities & OI", () => {
    expect(BACKPACK_BASE_URL).toBe("https://api.backpack.exchange/api/v1");
    const markets = parseBackpackMarkets(
      MARKETS_SAMPLE,
      MARK_PRICES_SAMPLE,
      OPEN_INTEREST_SAMPLE,
      NOW,
    );
    expect(markets).toHaveLength(2);

    const sol = markets?.find((m) => m.symbol === "SOL");
    expect(sol).toMatchObject({
      symbol: "SOL",
      venue: "backpack",
      markPriceUsd: "55.75",
      indexPriceUsd: "55.76",
      fundingRateHourlyBps: 0.125,
      maxLeverage: 50,
      minNotionalUsd: "10",
      lotSize: "0.01",
      takerFeeBps: 5,
      maintenanceMarginBps: 135,
      observedAt: NOW,
      source: { venue: "backpack", endpoint: "backpack /markets + /markPrices" },
    });
    expect(sol?.openInterestUsd).toBe("4988132.015");

    const nvda = markets?.find((m) => m.symbol === "NVDA");
    expect(nvda?.maxLeverage).toBe(10);
    expect(nvda?.maintenanceMarginBps).toBe(500);
    expect(nvda?.fundingRateHourlyBps).toBe(-0.1);
  });

  it("fails closed on malformed payloads or empty parsed sets", () => {
    expect(parseBackpackMarkets(null, MARK_PRICES_SAMPLE, null, NOW)).toBeNull();
    expect(parseBackpackMarkets(MARKETS_SAMPLE, null, null, NOW)).toBeNull();
    expect(parseBackpackMarkets(MARKETS_SAMPLE, [], null, NOW)).toBeNull();
  });

  it("maps canonical symbols (including k-prefix memes) and parses Backpack L2 depth", () => {
    expect(backpackBookSymbol("SOL")).toBe("SOL_USDC_PERP");
    expect(backpackBookSymbol("kBONK")).toBe("kBONK_USDC_PERP");
    expect(backpackBookSymbol("kPEPE")).toBe("kPEPE_USDC_PERP");
    expect(backpackBookSymbol("kSHIB")).toBe("kSHIB_USDC_PERP");

    const book = parseBackpackBook({
      bids: [
        ["55.70", "100"],
        ["55.74", "250.5"],
      ],
      asks: [
        ["55.76", "400"],
        ["55.75", "1725.5"],
      ],
    });
    expect(book).toEqual({
      bids: [
        { price: 55.74, size: 250.5 },
        { price: 55.7, size: 100 },
      ],
      asks: [
        { price: 55.75, size: 1725.5 },
        { price: 55.76, size: 400 },
      ],
    });
    expect(parseBackpackBook({ bids: [], asks: [] })).toBeNull();
    expect(parseBackpackBook(null)).toBeNull();
  });
});

describe("backpack loader, registry, orderbook, and guardrails integration", () => {
  it("loads markets via SWR cache, validates guardrails, and fails closed on errors", async () => {
    let calls = 0;
    const fetchFn: FetchFn = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.endsWith("/markets")) return jsonRes(MARKETS_SAMPLE);
      if (url.endsWith("/markPrices")) return jsonRes(MARK_PRICES_SAMPLE);
      if (url.endsWith("/openInterest")) return jsonRes(OPEN_INTEREST_SAMPLE);
      return new Response("not found", { status: 404 });
    };

    const registry = createPerpsVenueRegistry({
      fetchFn,
      clock: fixedClock(NOW),
      backpackBaseUrl: "https://bp.example.test///",
    });
    const first = await registry.fetchVenue("backpack", new AbortController().signal);
    const second = await registry.fetchVenue("backpack", new AbortController().signal);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(calls).toBe(3);

    const sol = first.ok ? first.markets.find((m) => m.symbol === "SOL") : undefined;
    expect(sol).toBeDefined();
    if (sol) {
      const preview = validatePerpsOrder(
        { symbol: "SOL", side: "long", collateralUsd: "100", leverage: 10, venue: "backpack" },
        sol,
        {
          perpsEnabled: true,
          allowedVenues: ["backpack"],
          maxLeverage: null,
          maxNotionalUsd: 100_000,
        },
        NOW,
      );
      expect(preview.ok).toBe(true);
      if (preview.ok) expect(preview.preview.venue).toBe("backpack");
    }

    const rateLimited = await loadBackpackMarkets({
      fetchFn: async () => new Response("", { status: 429 }),
      now: NOW,
      signal: new AbortController().signal,
    });
    expect(rateLimited).toEqual({ ok: false, venue: "backpack", reason: "rate_limited" });

    const unreachable = await loadBackpackMarkets({
      fetchFn: async () => {
        throw new Error("timeout");
      },
      now: NOW,
      signal: new AbortController().signal,
    });
    expect(unreachable).toEqual({ ok: false, venue: "backpack", reason: "unreachable" });
  });

  it("loads live Backpack L2 orderbooks via createPerpsOrderbookLoader", async () => {
    const loader = createPerpsOrderbookLoader({
      clock: fixedClock(NOW),
      backpackBaseUrl: "https://bp.example.test",
      fetchFn: async (input) => {
        expect(String(input)).toBe("https://bp.example.test/depth?symbol=SOL_USDC_PERP");
        return jsonRes({
          bids: [["55.74", "50"]],
          asks: [["55.76", "75"]],
        });
      },
    });
    const book = await loader.load("SOL", "backpack");
    expect(book.venue).toBe("backpack");
    expect(book.midPrice).toBe(55.75);
  });
});
