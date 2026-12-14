import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { asterBookSymbol, parseAsterBook, parseHyperliquidBook } from "./omnichain-book";
import {
  ASTER_BASE_URL,
  HYPERLIQUID_INFO_URL,
  LIGHTER_BASE_URL,
  ORDERLY_BASE_URL,
  parseAsterMarkets,
  parseHyperliquidMarkets,
  parseLighterMarkets,
  parseOrderlyMarkets,
} from "./omnichain-parse";

const NOW = unixMs(1_797_100_000_000);

describe("omnichain perps market parsers", () => {
  it("exports verified production base URLs", () => {
    expect(HYPERLIQUID_INFO_URL).toBe("https://api.hyperliquid.xyz/info");
    expect(ORDERLY_BASE_URL).toBe("https://api-evm.orderly.org");
    expect(LIGHTER_BASE_URL).toBe("https://mainnet.zklighter.elliot.ai");
    expect(ASTER_BASE_URL).toBe("https://fapi.asterdex.com");
  });

  it("parses Hyperliquid metaAndAssetCtxs accurately and fails closed on malformed payloads", () => {
    const markets = parseHyperliquidMarkets(
      [
        {
          universe: [
            { name: "SOL", maxLeverage: 20 },
            { name: "kBONK", maxLeverage: 10 },
            { name: "DEAD", maxLeverage: 5, isDelisted: true },
          ],
        },
        [
          { markPx: "180.5", oraclePx: "180.4", funding: "0.0000125", openInterest: "100000" },
          { markPx: "0.025", oraclePx: null, funding: "-0.00002", openInterest: "500000" },
          { markPx: "1.0", oraclePx: "1.0", funding: "0", openInterest: "10" },
        ],
      ],
      NOW,
    );
    expect(markets).toHaveLength(2);
    expect(markets?.[0]).toEqual({
      symbol: "SOL",
      venue: "hyperliquid",
      markPriceUsd: "180.5",
      indexPriceUsd: "180.4",
      fundingRateHourlyBps: 0.125,
      openInterestUsd: "18050000",
      maxLeverage: 20,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd: "10",
      takerFeeBps: 4.5,
      maintenanceMarginBps: 250,
      observedAt: NOW,
      source: { venue: "hyperliquid", endpoint: "hyperliquid /info metaAndAssetCtxs" },
    });
    expect(markets?.[1]).toMatchObject({
      symbol: "KBONK",
      indexPriceUsd: "0.025",
      fundingRateHourlyBps: -0.2,
      maintenanceMarginBps: 500,
    });
    expect(parseHyperliquidMarkets({ bad: true }, NOW)).toBeNull();
    expect(parseHyperliquidMarkets([{}], NOW)).toBeNull();
  });

  it("parses Orderly futures joined with optional info metadata", () => {
    const markets = parseOrderlyMarkets(
      {
        data: {
          rows: [
            {
              symbol: "PERP_SOL_USDC",
              status: "ACTIVE",
              mark_price: 180.2,
              index_price: 180.1,
              est_funding_rate: 0.0008,
              open_interest: 10_000,
            },
            {
              symbol: "PERP_PAUSED_USDC",
              status: "INACTIVE",
              mark_price: 10,
            },
          ],
        },
      },
      {
        data: {
          rows: [
            {
              symbol: "PERP_SOL_USDC",
              min_notional: 5,
              base_imr: 0.05,
              base_mmr: 0.025,
              funding_period: 8,
            },
          ],
        },
      },
      NOW,
    );
    expect(markets).toHaveLength(1);
    expect(markets?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "orderly",
      markPriceUsd: "180.2",
      indexPriceUsd: "180.1",
      fundingRateHourlyBps: 1,
      openInterestUsd: "1802000",
      maxLeverage: 20,
      minNotionalUsd: "5",
      takerFeeBps: 6,
      maintenanceMarginBps: 250,
    });
    expect(parseOrderlyMarkets({ data: null }, null, NOW)).toBeNull();
  });

  it("parses Lighter orderBookDetails + funding-rates (including 0 taker_fee) and drops hidden/frozen/spot", () => {
    const markets = parseLighterMarkets(
      {
        order_book_details: [
          {
            symbol: "SOL",
            market_id: 2,
            market_type: "perp",
            status: "active",
            is_frozen: false,
            taker_fee: "0.0000",
            min_quote_amount: "10.00",
            min_initial_margin_fraction: 500,
            maintenance_margin_fraction: 300,
            mark_price: "181.25",
            index_price: "181.20",
            open_interest_usd: "45000000.5",
            market_config: { hidden: false },
          },
          {
            symbol: "HIDDEN",
            market_id: 9,
            market_type: "perp",
            status: "active",
            is_frozen: false,
            mark_price: "10",
            market_config: { hidden: true },
          },
          {
            symbol: "SPOTSOL",
            market_id: 10,
            market_type: "spot",
            status: "active",
            mark_price: "181",
          },
        ],
      },
      {
        funding_rates: [
          { market_id: 2, exchange: "binance", symbol: "SOL", rate: 0.99 },
          { market_id: 2, exchange: "lighter", symbol: "SOL", rate: 0.0004 },
        ],
      },
      NOW,
    );
    expect(markets).toHaveLength(1);
    expect(markets?.[0]).toEqual({
      symbol: "SOL",
      venue: "lighter",
      markPriceUsd: "181.25",
      indexPriceUsd: "181.2",
      fundingRateHourlyBps: 0.5,
      openInterestUsd: "45000000.5",
      maxLeverage: 20,
      minLeverage: 1,
      leverageStep: 0.1,
      minNotionalUsd: "10",
      takerFeeBps: 0,
      maintenanceMarginBps: 300,
      observedAt: NOW,
      source: { venue: "lighter", endpoint: "lighter /api/v1/orderBookDetails" },
    });
    expect(parseLighterMarkets({}, null, NOW)).toBeNull();
  });

  it("parses Aster premiumIndex with and without exchangeInfo and fails closed on invalid input", () => {
    const withInfo = parseAsterMarkets(
      [
        {
          symbol: "SOLUSDT",
          markPrice: "182.0",
          indexPrice: "181.9",
          lastFundingRate: "0.0008",
        },
        {
          symbol: "OLDUSDT",
          markPrice: "5.0",
          indexPrice: "5.0",
          lastFundingRate: "0",
        },
      ],
      {
        symbols: [
          {
            symbol: "SOLUSDT",
            baseAsset: "SOL",
            quoteAsset: "USDT",
            contractType: "PERPETUAL",
            status: "TRADING",
            maintMarginPercent: "2.5",
            requiredMarginPercent: "4.0",
            filters: [{ filterType: "MIN_NOTIONAL", notional: "10" }],
          },
          {
            symbol: "OLDUSDT",
            baseAsset: "OLD",
            quoteAsset: "USDT",
            contractType: "PERPETUAL",
            status: "BREAK",
          },
        ],
      },
      NOW,
    );
    expect(withInfo).toHaveLength(1);
    expect(withInfo?.[0]).toEqual({
      symbol: "SOL",
      venue: "aster",
      markPriceUsd: "182",
      indexPriceUsd: "181.9",
      fundingRateHourlyBps: 1,
      openInterestUsd: null,
      maxLeverage: 25,
      minLeverage: 1,
      leverageStep: 1,
      minNotionalUsd: "10",
      takerFeeBps: 3.5,
      maintenanceMarginBps: 250,
      observedAt: NOW,
      source: { venue: "aster", endpoint: "aster /fapi/v1/premiumIndex" },
    });

    const withoutInfo = parseAsterMarkets(
      [{ symbol: "ETHUSDT", markPrice: "3200", indexPrice: "3201", lastFundingRate: "-0.0004" }],
      null,
      NOW,
    );
    expect(withoutInfo?.[0]).toMatchObject({
      symbol: "ETH",
      maxLeverage: 20,
      maintenanceMarginBps: 250,
      minNotionalUsd: "5",
      fundingRateHourlyBps: -0.5,
    });
    expect(parseAsterMarkets({ not: "array" }, null, NOW)).toBeNull();
  });
});

describe("omnichain L2 orderbook parsers", () => {
  it("maps Aster symbols and parses Hyperliquid + Aster L2 books strictly", () => {
    expect(asterBookSymbol("SOL")).toBe("SOLUSDT");
    expect(asterBookSymbol("kBONK")).toBe("1000BONKUSDT");
    expect(asterBookSymbol("kPEPE")).toBe("1000PEPEUSDT");
    expect(asterBookSymbol("kSHIB")).toBe("1000SHIBUSDT");
    expect(asterBookSymbol("BTCUSDT")).toBe("BTCUSDT");

    const hl = parseHyperliquidBook({
      levels: [
        [
          { px: "180.1", sz: "10" },
          { px: "180.5", sz: "5" },
          { px: "-1", sz: "5" },
        ],
        [
          { px: "181.0", sz: "8" },
          { px: "180.6", sz: "12" },
        ],
      ],
    });
    expect(hl).toEqual({
      bids: [
        { price: 180.5, size: 5 },
        { price: 180.1, size: 10 },
      ],
      asks: [
        { price: 180.6, size: 12 },
        { price: 181.0, size: 8 },
      ],
    });
    expect(parseHyperliquidBook({ levels: [] })).toBeNull();

    const aster = parseAsterBook({
      bids: [
        ["180.0", "2.5"],
        ["180.4", "1.2"],
        ["0", "5"],
      ],
      asks: [
        ["180.9", "4"],
        ["180.5", "3"],
      ],
    });
    expect(aster).toEqual({
      bids: [
        { price: 180.4, size: 1.2 },
        { price: 180.0, size: 2.5 },
      ],
      asks: [
        { price: 180.5, size: 3 },
        { price: 180.9, size: 4 },
      ],
    });
    expect(parseAsterBook({ bids: "nope" })).toBeNull();
  });
});
