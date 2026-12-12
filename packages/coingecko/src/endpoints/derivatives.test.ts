import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallRequest, CgCallResult } from "../call";
import {
  createDerivativesLoader,
  DERIVATIVES_TTL_MS,
  derivativeExchangesRequest,
  derivativeTickersRequest,
  parseDerivativeExchanges,
  parseDerivativeTickers,
} from "./derivatives";

const NOW = unixMs(1_797_000_000_000);

describe("coingecko derivatives endpoints", () => {
  it("builds exact requests for /derivatives/exchanges and /derivatives", () => {
    expect(derivativeExchangesRequest()).toEqual({
      host: "coins",
      path: "/derivatives/exchanges",
      query: { order: "open_interest_btc_desc", per_page: "15" },
      endpoint: "CG derivatives/exchanges",
    });
    expect(derivativeTickersRequest()).toEqual({
      host: "coins",
      path: "/derivatives",
      query: {},
      endpoint: "CG derivatives",
    });
  });

  it("parses derivative exchanges, filters untrusted images, and keeps missing fields null", () => {
    const parsed = parseDerivativeExchanges([
      {
        id: "hyperliquid",
        name: "Hyperliquid",
        open_interest_btc: 52_100.5,
        trade_volume_24h_btc: "184200.25",
        number_of_perpetual_pairs: 180,
        number_of_futures_pairs: 0,
        year_established: 2023,
        image: "https://coin-images.coingecko.com/markets/images/100/small/hl.png",
      },
      {
        id: "mystery",
        name: "Mystery Perps",
        open_interest_btc: null,
        trade_volume_24h_btc: "",
        year_established: "bad",
        image: "https://evil.example/logo.png",
      },
      { id: "", name: "Skipped" },
    ]);

    expect(parsed).toEqual([
      {
        id: "hyperliquid",
        name: "Hyperliquid",
        openInterestBtc: 52_100.5,
        tradeVolume24hBtc: 184_200.25,
        perpetualsCount: 180,
        futuresCount: 0,
        yearEstablished: 2023,
        image: "https://coin-images.coingecko.com/markets/images/100/small/hl.png",
      },
      {
        id: "mystery",
        name: "Mystery Perps",
        openInterestBtc: null,
        tradeVolume24hBtc: null,
        perpetualsCount: null,
        futuresCount: null,
        yearEstablished: null,
        image: null,
      },
    ]);
    expect(parseDerivativeExchanges({ not: "array" })).toBeNull();
  });

  it("filters perpetual contracts, sorts by openInterestUsd desc, and caps at 40", () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({
      market: "Binance (Futures)",
      symbol: `TOK${i}USDT`,
      index_id: `TOK${i}`,
      price: String(10 + i),
      price_percentage_change_24h: i % 2 === 0 ? 2.5 : -1.25,
      contract_type: "perpetual",
      funding_rate: 0.01,
      open_interest: (i + 1) * 1_000_000,
      volume_24h: (i + 1) * 5_000_000,
      basis: 0.02,
      spread: 0.01,
    }));
    rows.push({
      market: "Deribit",
      symbol: "BTC-28MAR26",
      index_id: "BTC",
      price: "95000",
      price_percentage_change_24h: 1.0,
      contract_type: "futures",
      funding_rate: 0,
      open_interest: 999_000_000,
      volume_24h: 999_000_000,
      basis: 0.5,
      spread: 0.02,
    });

    const parsed = parseDerivativeTickers(rows);
    expect(parsed).toHaveLength(40);
    expect(parsed?.[0]).toMatchObject({
      market: "Binance (Futures)",
      symbol: "TOK44USDT",
      indexId: "TOK44",
      priceUsd: 54,
      openInterestUsd: 45_000_000,
      volume24hUsd: 225_000_000,
      fundingRatePct: 0.01,
      basisPct: 0.02,
      spreadPct: 0.01,
    });
    expect(parsed?.some((t) => t.symbol === "BTC-28MAR26")).toBe(false);
    expect(parseDerivativeTickers(null)).toBeNull();
  });

  it("caches within 5m TTL, deduplicates in-flight calls, never caches failures, and respects abort", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let shouldFail = true;
    const seen: CgCallRequest[] = [];

    const call: CgCall = async (req): Promise<CgCallResult> => {
      calls += 1;
      seen.push(req);
      if (shouldFail) {
        return {
          ok: false,
          reason: "rate_limited",
          retryAt: unixMs(clock.now() + 5_000),
          errorCode: 429,
        };
      }
      if (req.path === "/derivatives/exchanges") {
        return {
          ok: true,
          fetchedAt: clock.now(),
          json: [{ id: "hl", name: "Hyperliquid", open_interest_btc: 40_000 }],
        };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: [
          {
            market: "Hyperliquid",
            symbol: "SOL-USD",
            index_id: "SOL",
            price: "180.5",
            contract_type: "perpetual",
            open_interest: 500_000_000,
          },
        ],
      };
    };

    const loader = createDerivativesLoader(call, clock);

    const aborted = new AbortController();
    aborted.abort();
    expect(await loader.exchanges(aborted.signal)).toEqual({
      ok: false,
      reason: "unreachable",
      retryAt: null,
    });
    expect(calls).toBe(0);

    // Failures are never cached.
    const failed = await loader.exchanges();
    expect(failed.ok).toBe(false);
    expect(calls).toBe(1);

    shouldFail = false;
    // Concurrent single-flight deduplication.
    const [a, b] = await Promise.all([loader.exchanges(), loader.exchanges()]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    // Cache hit within TTL.
    clock.advance(DERIVATIVES_TTL_MS - 1_000);
    const cached = await loader.exchanges();
    expect(cached.ok).toBe(true);
    expect(calls).toBe(2);

    // Refreshes after TTL expiry.
    clock.advance(2_000);
    const refreshed = await loader.exchanges();
    expect(refreshed.ok).toBe(true);
    expect(calls).toBe(3);

    // Tickers endpoint works independently.
    const tickers = await loader.tickers("report");
    expect(tickers.ok).toBe(true);
    if (tickers.ok) {
      expect(tickers.value[0]?.symbol).toBe("SOL-USD");
    }
    expect(seen.at(-1)?.path).toBe("/derivatives");
  });
});
