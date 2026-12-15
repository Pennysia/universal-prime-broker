import type { DerivativesLoader, DerivativeTicker } from "@upb/coingecko/endpoints/derivatives";
import { unixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness } from "../../http/testing";
import {
  annotateMarketsWithCexEdge,
  computeBasisSpreadBps,
  computeFundingEdge24hBps,
  computePerpsMarketCexEdge,
  selectCexBenchmarks,
} from "./cex-basis";
import { matchCexExchange, normalizePerpAsset, parseCexContractAsset } from "./cex-match";
import { createPerpsRoutes } from "./routes";
import type { PerpsGuardrailConfig, PerpsMarket, PerpsVenueId } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_760_000_000_000);

function makeTicker(overrides: Partial<DerivativeTicker> = {}): DerivativeTicker {
  return {
    market: "Binance (Futures)",
    symbol: "SOLUSDT",
    indexId: "SOL",
    priceUsd: 200,
    priceChange24hPct: 1.5,
    fundingRatePct: 0.02, // 0.02% / 8h = 2 bps / 8h = 6 bps / 24h
    openInterestUsd: 500_000_000,
    volume24hUsd: 2_000_000_000,
    basisPct: 0.04,
    spreadPct: 0.01,
    ...overrides,
  };
}

function makeMarket(overrides: Partial<PerpsMarket> = {}): PerpsMarket {
  return {
    symbol: "SOL",
    venue: "pacifica",
    markPriceUsd: "200.20",
    indexPriceUsd: "200.00",
    fundingRateHourlyBps: 0.075, // 0.075 * 24 = 1.8 bps / 24h
    openInterestUsd: "25000000",
    maxLeverage: 20,
    minNotionalUsd: "10",
    takerFeeBps: 4,
    maintenanceMarginBps: 250,
    observedAt: NOW,
    source: { venue: "pacifica", endpoint: "pacifica/markets" },
    ...overrides,
  };
}

describe("cex-match canonical normalization and strict filtering", () => {
  it("normalizes canonical aliases and 1000x scaled prefixes without mangling K-initial tokens", () => {
    expect(normalizePerpAsset("SOL")).toEqual({ canonical: "SOL", multiplier: 1n });
    expect(normalizePerpAsset("wsol")).toEqual({ canonical: "SOL", multiplier: 1n });
    expect(normalizePerpAsset("XBT")).toEqual({ canonical: "BTC", multiplier: 1n });
    expect(normalizePerpAsset("kBONK")).toEqual({ canonical: "BONK", multiplier: 1_000n });
    expect(normalizePerpAsset("1000PEPE")).toEqual({ canonical: "PEPE", multiplier: 1_000n });
    // KAITO / KAS / KSM are NOT 1000x scaled!
    expect(normalizePerpAsset("KAITO")).toEqual({ canonical: "KAITO", multiplier: 1n });
    expect(normalizePerpAsset("KAS")).toEqual({ canonical: "KAS", multiplier: 1n });
    expect(normalizePerpAsset("bad symbol!")).toBeNull();
  });

  it("accepts major CEX venues and rejects onchain DEX venues and non-USD/mismatched contracts", () => {
    expect(matchCexExchange("Binance (Futures)")?.label).toBe("Binance");
    expect(matchCexExchange("Bybit (Futures)")?.label).toBe("Bybit");
    expect(matchCexExchange("OKX (Futures)")?.label).toBe("OKX");
    expect(matchCexExchange("Hyperliquid")).toBeNull();
    expect(matchCexExchange("Jupiter Perps")).toBeNull();
    expect(matchCexExchange("Pacifica")).toBeNull();

    expect(parseCexContractAsset(makeTicker({ symbol: "SOLUSDT", indexId: "SOL" }))).toEqual({
      canonical: "SOL",
      multiplier: 1n,
    });
    expect(parseCexContractAsset(makeTicker({ symbol: "ETH-USDT-SWAP", indexId: "ETH" }))).toEqual({
      canonical: "ETH",
      multiplier: 1n,
    });
    expect(parseCexContractAsset(makeTicker({ symbol: "1000BONKUSDT", indexId: "BONK" }))).toEqual({
      canonical: "BONK",
      multiplier: 1_000n,
    });
    // Coin-margined / cross pairs and mismatched indexIds fail closed.
    expect(parseCexContractAsset(makeTicker({ symbol: "ETHBTC", indexId: "ETH" }))).toBeNull();
    expect(parseCexContractAsset(makeTicker({ symbol: "BTC-28MAR26", indexId: "BTC" }))).toBeNull();
    expect(parseCexContractAsset(makeTicker({ symbol: "SOLUSDT", indexId: "BTC" }))).toBeNull();
    expect(parseCexContractAsset(makeTicker({ symbol: "SOL-PERP", indexId: null }))).toBeNull();
  });
});

describe("cex-basis exact bigint math and freshness gating", () => {
  it("computes exact bigint funding edge (bps/24h) and basis spread (bps) with zero float drift", () => {
    // CEX: 0.02% / 8h = 6.00 bps/24h; Onchain: 0.075 bps/hr = 1.80 bps/24h -> +4.20 bps/24h cheaper
    expect(computeFundingEdge24hBps(0.075, 0.02)).toEqual({
      onchainFundingRate24hBps: 1.8,
      cexFundingRate24hBps: 6,
      fundingEdge24hBps: 4.2,
    });
    // Onchain more expensive than CEX
    expect(computeFundingEdge24hBps(0.3, 0.01)).toEqual({
      onchainFundingRate24hBps: 7.2,
      cexFundingRate24hBps: 3,
      fundingEdge24hBps: -4.2,
    });
    // Missing side fails closed to null
    expect(computeFundingEdge24hBps(null, 0.01).fundingEdge24hBps).toBeNull();
    expect(computeFundingEdge24hBps(0.1, null).fundingEdge24hBps).toBeNull();

    // Basis spread: onchain $200.20 vs CEX $200.00 -> +10.00 bps premium
    expect(computeBasisSpreadBps("200.20", 1n, 200, 1n)).toBe(10);
    // Discount: onchain $199.50 vs CEX $200.00 -> -25.00 bps
    expect(computeBasisSpreadBps("199.50", 1n, 200, 1n)).toBe(-25);
    // Unit-normalized 1000x comparison: kBONK at $0.0201 vs 1x BONK at $0.00002 -> +50.00 bps
    expect(computeBasisSpreadBps("0.0201", 1_000n, 0.00002, 1n)).toBe(50);
    // kBONK at $0.0201 vs 1000BONK at $0.0200 -> +50.00 bps
    expect(computeBasisSpreadBps("0.0201", 1_000n, 0.02, 1_000n)).toBe(50);
    // Invalid / zero fails closed
    expect(computeBasisSpreadBps("0", 1n, 200, 1n)).toBeNull();
    expect(computeBasisSpreadBps("200", 1n, null, 1n)).toBeNull();
  });

  it("fails closed when derivatives snapshot is stale (> MAX_AGE_MS.shopGate) or symbol is unmatched", () => {
    const tickers = [makeTicker()];
    const market = makeMarket();

    // Fresh within MAX_AGE_MS.shopGate (60s)
    const fresh = computePerpsMarketCexEdge(
      market,
      tickers,
      unixMs(NOW - MAX_AGE_MS.shopGate),
      NOW,
    );
    expect(fresh).toMatchObject({
      exchangeLabel: "Binance",
      cexSymbol: "SOLUSDT",
      fundingEdge24hBps: 4.2,
      basisSpreadBps: 10,
    });

    // Stale by 1ms fails closed
    expect(
      computePerpsMarketCexEdge(market, tickers, unixMs(NOW - MAX_AGE_MS.shopGate - 1), NOW),
    ).toBeNull();
    // Future skew > 30s fails closed
    expect(computePerpsMarketCexEdge(market, tickers, unixMs(NOW + 31_000), NOW)).toBeNull();
    // Unknown observedAt fails closed
    expect(computePerpsMarketCexEdge(market, tickers, null, NOW)).toBeNull();
    // Unmatched symbol fails closed
    expect(
      computePerpsMarketCexEdge(makeMarket({ symbol: "UNLISTEDXYZ" }), tickers, NOW, NOW),
    ).toBeNull();
  });

  it("uses all 40 CoinGecko derivative tickers without slicing to 6 and prefers Tier-1 CEX", () => {
    const fortyTickers: DerivativeTicker[] = Array.from({ length: 39 }, (_, i) =>
      makeTicker({
        market: "Bybit (Futures)",
        symbol: `ASSET${i}USDT`,
        indexId: `ASSET${i}`,
        priceUsd: 10 + i,
        openInterestUsd: 100_000_000 - i * 1_000_000,
      }),
    );
    // Place JUP at index 39 (40th ticker) — would be dropped if sliced to 6!
    fortyTickers.push(
      makeTicker({
        market: "Binance (Futures)",
        symbol: "JUPUSDT",
        indexId: "JUP",
        priceUsd: 1.0,
        fundingRatePct: 0.015, // 4.5 bps/24h
        openInterestUsd: 50_000_000,
      }),
    );

    const benchmarks = selectCexBenchmarks(fortyTickers, NOW, NOW);
    expect(Object.keys(benchmarks)).toHaveLength(40);
    expect(benchmarks["JUP"]?.exchangeLabel).toBe("Binance");

    const { marketsBySymbol } = annotateMarketsWithCexEdge(
      {
        JUP: [makeMarket({ symbol: "JUP", markPriceUsd: "1.002", fundingRateHourlyBps: 0.05 })],
      },
      fortyTickers,
      NOW,
      NOW,
    );
    expect(marketsBySymbol["JUP"]?.[0]?.cexEdge).toMatchObject({
      exchangeLabel: "Binance",
      cexSymbol: "JUPUSDT",
      fundingEdge24hBps: 3.3, // 4.5 - 1.2
      basisSpreadBps: 20, // (1.002 - 1.0) / 1.0 = +20 bps
    });
  });
});

describe("perps routes CEX benchmark integration", () => {
  function buildApp(derivatives: DerivativesLoader | undefined) {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const venues: PerpsVenueRegistry = {
      async fetchVenue(venue) {
        if (venue !== "pacifica") return { ok: false, venue, reason: "unreachable" };
        return { ok: true, venue: "pacifica", markets: [makeMarket()] };
      },
      async listAll(_signal, only) {
        const wanted = new Set<PerpsVenueId>(only ?? ["pacifica"]);
        if (!wanted.has("pacifica")) return [];
        return [{ ok: true, venue: "pacifica", markets: [makeMarket()] }];
      },
    };
    const config: PerpsGuardrailConfig = {
      perpsEnabled: true,
      allowedVenues: ["pacifica"],
      maxLeverage: 20,
      maxNotionalUsd: 50_000,
    };
    const routes = createPerpsRoutes({
      venues,
      config,
      ...(derivatives === undefined ? {} : { derivatives }),
    });
    return routeHarness(routes, { clock, log, timers });
  }

  it("annotates GET /api/v1/perps/markets and POST /api/v1/perps/preview with live CEX edge", async () => {
    const derivatives: DerivativesLoader = {
      exchanges: async () => ({ ok: true, value: [] }),
      tickers: async () => ({ ok: true, value: [makeTicker()] }),
    };
    const app = buildApp(derivatives);

    const mRes = await app.fetch("/api/v1/perps/markets");
    expect(mRes.status).toBe(200);
    const mBody = (await mRes.json()) as {
      marketsBySymbol: Record<string, PerpsMarket[]>;
      cexBenchmarks: Record<string, { exchangeLabel: string }>;
    };
    expect(mBody.cexBenchmarks["SOL"]?.exchangeLabel).toBe("Binance");
    expect(mBody.marketsBySymbol["SOL"]?.[0]?.cexEdge).toMatchObject({
      exchangeLabel: "Binance",
      fundingEdge24hBps: 4.2,
      basisSpreadBps: 10,
    });

    const pRes = await app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
      }),
    );
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as {
      previews: { cexEdge?: { exchangeLabel: string; fundingEdge24hBps: number } | null }[];
    };
    expect(pBody.previews[0]?.cexEdge).toMatchObject({
      exchangeLabel: "Binance",
      fundingEdge24hBps: 4.2,
    });
  });

  it("degrades cleanly without failing perps routes when CEX derivatives loader fails", async () => {
    const failingDerivatives: DerivativesLoader = {
      exchanges: async () => ({ ok: false, reason: "unreachable", retryAt: null }),
      tickers: async () => ({ ok: false, reason: "rate_limited", retryAt: null }),
    };
    const app = buildApp(failingDerivatives);

    const mRes = await app.fetch("/api/v1/perps/markets");
    expect(mRes.status).toBe(200);
    const mBody = (await mRes.json()) as { marketsBySymbol: Record<string, PerpsMarket[]> };
    expect(mBody.marketsBySymbol["SOL"]?.[0]?.cexEdge).toBeUndefined();
  });
});
