import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../../infra/cache";
import { validatePerpsOrder } from "../guardrails";
import { createPerpsVenueRegistry } from "../venues";
import {
  GMTRADE_BASE_URL,
  GMTRADE_PAIRS_PATH,
  loadGmtradeMarkets,
  parseGmtradeMarkets,
} from "./gmtrade";

const NOW = unixMs(1_797_195_318_000); // 2026-12-13T20:55:18Z
const NEXT_HOUR_S = 1_797_195_600; // 2026-12-13T21:00:00Z

function samplePayload() {
  return [
    {
      ticker_id: "SOL/USD[WSOL-USDC]",
      base_currency: "SOL",
      target_currency: "USD",
      product_type: "Perpetual",
      last_price: 57.95246,
      liquidity_in_usd: 281_947.14,
      open_interest: 14_088.63,
      funding_rate: 0.000788175,
      next_funding_rate: 0.000788175,
      next_funding_rate_timestamp: NEXT_HOUR_S,
      funding_interval_minutes: 60,
    },
    {
      ticker_id: "SOL/USD[USDC-USDC]",
      base_currency: "SOL",
      target_currency: "USD",
      product_type: "Perpetual",
      last_price: 57.95281,
      liquidity_in_usd: 874_558.8853847738,
      open_interest: 963_666.762195003,
      funding_rate: 0.002914356956184,
      next_funding_rate: 0.002914356956184,
      next_funding_rate_timestamp: NEXT_HOUR_S,
      funding_interval_minutes: 60,
    },
    {
      ticker_id: "AAVE/USD[WSOL-USDC]",
      base_currency: "AAVE",
      target_currency: "USD",
      product_type: "Perpetual",
      last_price: 90.346915,
      liquidity_in_usd: 43_029.648,
      open_interest: 8_938.376173947,
      funding_rate: -0.0102347727988248,
      next_funding_rate: -0.0102347727988248,
      next_funding_rate_timestamp: NEXT_HOUR_S,
      funding_interval_minutes: 60,
    },
    {
      ticker_id: "BTC/USD[USDC-USDC]",
      base_currency: "BTC",
      target_currency: "USD",
      product_type: "Perpetual",
      last_price: 47_952.075,
      liquidity_in_usd: 1_153_179.33,
      open_interest: 936_221.531201,
      funding_rate: 0.008,
      next_funding_rate_timestamp: NEXT_HOUR_S,
      funding_interval_minutes: 480,
    },
  ];
}

describe("gmtrade perps market parser", () => {
  it("exports verified production base URL and path", () => {
    expect(GMTRADE_BASE_URL).toBe("https://arbitrum.gmxapi.io");
    expect(GMTRADE_PAIRS_PATH).toBe("/v1/pairs/solana");
  });

  it("parses pools accurately, deduplicates by liquidity_in_usd, and normalizes funding to bps/hr", () => {
    const markets = parseGmtradeMarkets(samplePayload(), NOW);
    expect(markets).toHaveLength(3);

    const sol = markets?.find((m) => m.symbol === "SOL");
    expect(sol).toEqual({
      symbol: "SOL",
      venue: "gmtrade",
      markPriceUsd: "57.95281",
      indexPriceUsd: "57.95281",
      fundingRateHourlyBps: 0.2914,
      openInterestUsd: "963666.762195",
      maxLeverage: 100,
      minLeverage: 1.1,
      leverageStep: 0.01,
      minNotionalUsd: "10",
      takerFeeBps: 2.4,
      maintenanceMarginBps: 50,
      observedAt: NOW,
      source: { venue: "gmtrade", endpoint: "gmtrade /v1/pairs/solana" },
    });

    const aave = markets?.find((m) => m.symbol === "AAVE");
    expect(aave).toMatchObject({
      symbol: "AAVE",
      markPriceUsd: "90.346915",
      fundingRateHourlyBps: -1.0235,
      openInterestUsd: "8938.376173",
    });

    // 0.008% over 480m (8h) => 0.001%/hr => 0.1 bps/hr
    const btc = markets?.find((m) => m.symbol === "BTC");
    expect(btc).toMatchObject({
      symbol: "BTC",
      markPriceUsd: "47952.075",
      fundingRateHourlyBps: 0.1,
    });
  });

  it("tie-breaks equal liquidity pools by open_interest then [USDC-USDC]", () => {
    const markets = parseGmtradeMarkets(
      [
        {
          ticker_id: "ETH/USD[WETH-USDC]",
          base_currency: "ETH",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: 1477.5,
          liquidity_in_usd: 100_000,
          open_interest: 50_000,
          funding_rate: 0.001,
          next_funding_rate_timestamp: NEXT_HOUR_S,
          funding_interval_minutes: 60,
        },
        {
          ticker_id: "ETH/USD[USDC-USDC]",
          base_currency: "ETH",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: 1477.6,
          liquidity_in_usd: 100_000,
          open_interest: 50_000,
          funding_rate: 0.002,
          next_funding_rate_timestamp: NEXT_HOUR_S,
          funding_interval_minutes: 60,
        },
      ],
      NOW,
    );
    expect(markets).toHaveLength(1);
    expect(markets?.[0]?.markPriceUsd).toBe("1477.6");
    expect(markets?.[0]?.fundingRateHourlyBps).toBe(0.2);
  });

  it("fails closed on malformed payloads, stale funding timestamps, zero/negative prices, and spot pairs", () => {
    expect(parseGmtradeMarkets(null, NOW)).toBeNull();
    expect(parseGmtradeMarkets({ pairs: [] }, NOW)).toBeNull();
    expect(parseGmtradeMarkets("bad", NOW)).toBeNull();
    expect(parseGmtradeMarkets([], NOW)).toBeNull();

    const filtered = parseGmtradeMarkets(
      [
        {
          ticker_id: "ZERO/USD[USDC-USDC]",
          base_currency: "ZERO",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: 0,
          next_funding_rate_timestamp: NEXT_HOUR_S,
        },
        {
          ticker_id: "NEG/USD[USDC-USDC]",
          base_currency: "NEG",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: -12.5,
          next_funding_rate_timestamp: NEXT_HOUR_S,
        },
        {
          ticker_id: "STALE/USD[USDC-USDC]",
          base_currency: "STALE",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: 100,
          // 10 minutes past expected funding timestamp => stale
          next_funding_rate_timestamp: Math.floor(NOW / 1_000) - 600,
        },
        {
          ticker_id: "SPOT/USD",
          base_currency: "SOL",
          target_currency: "USD",
          product_type: "Spot",
          last_price: 58,
        },
        {
          ticker_id: "EUR/EUR",
          base_currency: "EUR",
          target_currency: "EUR",
          product_type: "Perpetual",
          last_price: 1.1,
        },
        {
          ticker_id: "BAD-SYM/USD",
          base_currency: "BAD/SYM",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: 10,
        },
        {
          ticker_id: "GOOD/USD[USDC-USDC]",
          base_currency: "DOGE",
          target_currency: "USD",
          product_type: "Perpetual",
          last_price: "0.1825",
          open_interest: 0,
          funding_rate: "bad",
          funding_interval_minutes: 0,
          next_funding_rate_timestamp: NEXT_HOUR_S,
        },
      ],
      NOW,
    );
    expect(filtered).toHaveLength(1);
    expect(filtered?.[0]).toMatchObject({
      symbol: "DOGE",
      markPriceUsd: "0.1825",
      fundingRateHourlyBps: null,
      openInterestUsd: null,
    });
  });
});

describe("gmtrade loader, venues registry, and guardrails integration", () => {
  it("loads markets via injected fetchFn and classifies 429, 5xx, network errors, and bad JSON", async () => {
    const requestedUrls: string[] = [];
    const ok = await loadGmtradeMarkets({
      baseUrl: "https://gmtrade.example.test///",
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify(samplePayload()), { status: 200 });
      },
    });
    expect(requestedUrls).toEqual(["https://gmtrade.example.test/v1/pairs/solana"]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.markets).toHaveLength(3);

    const rateLimited = await loadGmtradeMarkets({
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async () => new Response("slow down", { status: 429 }),
    });
    expect(rateLimited).toEqual({ ok: false, venue: "gmtrade", reason: "rate_limited" });

    const serverErr = await loadGmtradeMarkets({
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async () => new Response("down", { status: 503 }),
    });
    expect(serverErr).toEqual({ ok: false, venue: "gmtrade", reason: "unreachable" });

    const netErr = await loadGmtradeMarkets({
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async () => {
        throw new Error("ECONNRESET");
      },
    });
    expect(netErr).toEqual({ ok: false, venue: "gmtrade", reason: "unreachable" });

    const badJson = await loadGmtradeMarkets({
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async () => new Response("{broken", { status: 200 }),
    });
    expect(badJson).toEqual({ ok: false, venue: "gmtrade", reason: "bad_response" });

    const emptyArr = await loadGmtradeMarkets({
      now: NOW,
      signal: new AbortController().signal,
      fetchFn: async () => new Response("[]", { status: 200 }),
    });
    expect(emptyArr).toEqual({ ok: false, venue: "gmtrade", reason: "bad_response" });
  });

  it("integrates with createPerpsVenueRegistry (SWR cache + gmtradeBaseUrl + timeout) and guardrails", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let fetchCount = 0;

    const registry = createPerpsVenueRegistry({
      clock,
      timers,
      cache,
      gmtradeBaseUrl: "https://custom-gmtrade.test",
      fetchFn: async (input) => {
        fetchCount += 1;
        expect(String(input)).toBe("https://custom-gmtrade.test/v1/pairs/solana");
        return new Response(JSON.stringify(samplePayload()), { status: 200 });
      },
    });

    const first = await registry.fetchVenue("gmtrade", new AbortController().signal);
    const second = await registry.fetchVenue("gmtrade", new AbortController().signal);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(fetchCount).toBe(1);

    if (!first.ok) throw new Error("expected ok");
    const sol = first.markets.find((m) => m.symbol === "SOL");
    if (sol === undefined) throw new Error("expected SOL");

    const cfg = {
      perpsEnabled: true,
      allowedVenues: ["gmtrade"] as const,
      maxLeverage: 20,
      maxNotionalUsd: 10_000,
    };

    const preview = validatePerpsOrder(
      { symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5 },
      sol,
      cfg,
      NOW,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("expected preview");
    expect(preview.preview).toMatchObject({
      venue: "gmtrade",
      symbol: "SOL",
      sizeUsd: "500",
      estFeeUsd: "0.12",
      fundingRateHourlyBps: 0.2914,
      executableActions: ["open", "close"],
    });

    // Guardrail refuses stale GMTrade snapshot (> 60s old).
    const stale = validatePerpsOrder(
      { symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5 },
      sol,
      cfg,
      unixMs(NOW + 61_000),
    );
    expect(stale).toMatchObject({ ok: false, code: "stale_market" });
  });
});
