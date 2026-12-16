import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { validatePerpsOrder } from "./guardrails";
import { parseJupiterPerpsMarkets, parsePacificaMarkets, parsePhoenixMarkets } from "./parse";
import { createPerpsRoutes } from "./routes";
import {
  ALL_PERPS_VENUES,
  type PerpsGuardrailConfig,
  type PerpsMarket,
  SOLANA_NATIVE_PERPS_VENUES,
} from "./types";
import { createPerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_760_000_000_000);
const okJson = (v: unknown): Response => new Response(JSON.stringify(v), { status: 200 });

const samplePacifica = () => ({
  info: JSON.parse(
    '{"success":true,"data":[{"symbol":"SOL","tick_size":"0.01","lot_size":"0.1","max_leverage":20,"min_order_size":"10","max_order_size":"500000"}]}',
  ) as Record<string, unknown>,
  prices: JSON.parse(
    '{"success":true,"data":[{"symbol":"SOL","mark":"100.5","oracle":"100.4","funding":"0.0000125","next_funding":"0.0000125","open_interest":"500000"}]}',
  ) as Record<string, unknown>,
  fees: { success: true, data: [{ level: 0, taker_fee_rate: "0.0004" }] },
});

const samplePhoenix = () =>
  JSON.parse(
    '{"markets":[{"symbol":"SOL","marketStatus":"active","takerFee":0.00035,"leverageTiers":[{"maxLeverage":15,"maxSizeBaseLots":100000}],"riskFactors":{"maintenanceBps":200},"fundingIntervalSeconds":3600,"minNotionalUsd":"10","statsSnapshot":{"markPrice":"100.2","indexPrice":"100.4","fundingRatePercentage":"0.002","openInterestUsd":"40000000"}}]}',
  ) as Record<string, unknown>;

const sampleJupiter = () =>
  JSON.parse(
    '{"markets":[{"symbol":"SOL-PERP","markPrice":"100.3","indexPrice":"100.4","fundingRateHourlyBps":0.45,"openInterestUsd":"120000000","maxLeverage":50,"minNotionalUsd":"10","takerFeeBps":6,"maintenanceMarginBps":100}]}',
  ) as Record<string, unknown>;

const sampleGmtrade = () =>
  JSON.parse(
    `[{"ticker_id":"SOL/USD[USDC-USDC]","base_currency":"SOL","target_currency":"USD","product_type":"Perpetual","last_price":100.25,"liquidity_in_usd":900000,"open_interest":80000000,"funding_rate":0.002,"next_funding_rate_timestamp":${Math.floor(NOW / 1_000) + 3_600},"funding_interval_minutes":60}]`,
  ) as unknown[];

function makeMarket(overrides: Partial<PerpsMarket> = {}): PerpsMarket {
  return {
    symbol: "SOL",
    venue: "pacifica",
    markPriceUsd: "100",
    indexPriceUsd: "100",
    fundingRateHourlyBps: 0.125,
    openInterestUsd: "1000000000",
    maxLeverage: 20,
    minNotionalUsd: "10",
    takerFeeBps: 5,
    maintenanceMarginBps: 50,
    observedAt: NOW,
    source: { venue: "pacifica", endpoint: "pacifica /info + /info/prices" },
    ...overrides,
  };
}

function baseConfig(overrides: Partial<PerpsGuardrailConfig> = {}): PerpsGuardrailConfig {
  return {
    perpsEnabled: true,
    allowedVenues: ["pacifica", "phoenix", "jupiter_perps"],
    allowedSymbols: ["SOL", "BTC", "ETH"],
    maxLeverage: 10,
    minLeverage: 1,
    maxNotionalUsd: 5_000,
    ...overrides,
  };
}

describe("perps/venues & parse", () => {
  it("parses Pacifica, Phoenix, and Jupiter Perps market snapshots accurately", () => {
    const pac = samplePacifica();
    const pacMarkets = parsePacificaMarkets(pac.info, pac.prices, pac.fees, NOW);
    expect(pacMarkets).toHaveLength(1);
    expect(pacMarkets?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "pacifica",
      markPriceUsd: "100.5",
      indexPriceUsd: "100.4",
      maxLeverage: 20,
      takerFeeBps: 4,
      openInterestUsd: "50250000",
    });

    const phxMarkets = parsePhoenixMarkets(samplePhoenix(), NOW);
    expect(phxMarkets).toHaveLength(1);
    expect(phxMarkets?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "phoenix",
      markPriceUsd: "100.2",
      maxLeverage: 15,
      takerFeeBps: 3.5,
      maintenanceMarginBps: 200,
    });

    const jupMarkets = parseJupiterPerpsMarkets(sampleJupiter(), NOW);
    expect(jupMarkets).toHaveLength(1);
    expect(jupMarkets?.[0]).toMatchObject({
      symbol: "SOL",
      venue: "jupiter_perps",
      markPriceUsd: "100.3",
      maxLeverage: 50,
      takerFeeBps: 6,
    });
  });

  it("fails closed on upstream HTTP errors and malformed responses (never synthesizes prices)", async () => {
    expect(parsePacificaMarkets({ bad: true }, { bad: true }, null, NOW)).toBeNull();
    expect(parsePhoenixMarkets("not-an-object", NOW)).toBeNull();
    expect(parseJupiterPerpsMarkets({ markets: "nope" }, NOW)).toBeNull();

    const clock = fixedClock(NOW);
    let calls = 0;
    const registry = createPerpsVenueRegistry({
      clock,
      jupiterPerpsUrl: "https://perps.example.test/v1/market-stats",
      fetchFn: async (input) => {
        calls++;
        const url = String(input);
        if (url.includes("pacifica")) return new Response("error", { status: 503 });
        if (url.includes("phoenix")) return new Response("rate limited", { status: 429 });
        if (url.includes("gmxapi")) return new Response("error", { status: 503 });
        return new Response("not json{{{", { status: 200 });
      },
    });

    const results = await registry.listAll(
      new AbortController().signal,
      SOLANA_NATIVE_PERPS_VENUES,
    );
    expect(results).toEqual([
      { ok: false, venue: "pacifica", reason: "unreachable" },
      { ok: false, venue: "phoenix", reason: "rate_limited" },
      { ok: false, venue: "jupiter_perps", reason: "bad_response" },
      { ok: false, venue: "gmtrade", reason: "unreachable" },
      { ok: false, venue: "bulk", reason: "bad_response" },
      { ok: false, venue: "bullet", reason: "bad_response" },
      { ok: false, venue: "imperial", reason: "unreachable" },
      { ok: false, venue: "velocity", reason: "bad_response" },
    ]);
    // Failed calls are not cached: retrying hits upstream again.
    const callsBefore = calls;
    await registry.fetchVenue("phoenix", new AbortController().signal);
    expect(calls).toBeGreaterThan(callsBefore);
  });

  it("times out a hung venue within venueTimeoutMs without blocking other venues or poisoning SWR", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let hangPhoenix = true;
    const registry = createPerpsVenueRegistry({
      clock,
      timers,
      cache,
      venueTimeoutMs: 2_000,
      jupiterPerpsUrl: "https://perps.example.test/v1/market-stats",
      fetchFn: async (input, init) => {
        const url = String(input);
        if (url.includes("phoenix") && hangPhoenix) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            });
          });
        }
        if (url.includes("phoenix"))
          return new Response(JSON.stringify(samplePhoenix()), { status: 200 });
        if (url.includes("pacifica")) {
          const pac = samplePacifica();
          const body = url.endsWith("/prices")
            ? pac.prices
            : url.endsWith("/fees")
              ? pac.fees
              : pac.info;
          return new Response(JSON.stringify(body), { status: 200 });
        }
        if (url.includes("gmxapi")) return okJson(sampleGmtrade());
        return okJson(sampleJupiter());
      },
    });

    const pending = registry.listAll(new AbortController().signal, SOLANA_NATIVE_PERPS_VENUES);
    // Let fast venues finish Response.json() before firing phoenix's hung timer.
    await new Promise<void>((r) => setImmediate(r));
    timers.tick(2_000);
    const first = await pending;
    expect(first.find((r) => r.venue === "pacifica")?.ok).toBe(true);
    expect(first.find((r) => r.venue === "jupiter_perps")?.ok).toBe(true);
    expect(first.find((r) => r.venue === "gmtrade")?.ok).toBe(true);
    expect(first.find((r) => r.venue === "phoenix")).toEqual({
      ok: false,
      venue: "phoenix",
      reason: "unreachable",
    });
    expect(timers.pending()).toBe(0);

    // Subsequent request after Phoenix recovers succeeds (SWR flights map was not poisoned).
    hangPhoenix = false;
    const recovered = await registry.fetchVenue("phoenix", new AbortController().signal);
    expect(recovered.ok).toBe(true);
    expect(timers.pending()).toBe(0);
  });
});

describe("perps/guardrails", () => {
  it("computes exact isolated-margin liquidation prices and fees for longs and shorts", () => {
    const market = makeMarket({
      markPriceUsd: "100",
      takerFeeBps: 5,
      maintenanceMarginBps: 50,
      openInterestUsd: "1000000000", // negligible impact => 0 bps
    });
    const cfg = baseConfig();

    // Long: $100 collateral × 10x = $1000 size; fee = $0.50; maint = $5.00; buffer = $94.50 => liq = $90.55
    const longRes = validatePerpsOrder(
      { symbol: "SOL", side: "long", collateralUsd: "100", leverage: 10 },
      market,
      cfg,
      NOW,
    );
    expect(longRes.ok).toBe(true);
    if (!longRes.ok) throw new Error("expected ok");
    expect(longRes.preview.sizeUsd).toBe("1000");
    expect(longRes.preview.estFeeUsd).toBe("0.5");
    expect(longRes.preview.priceImpactBps).toBe(0);
    expect(longRes.preview.entryPriceUsd).toBe("100");
    expect(longRes.preview.estLiquidationPriceUsd).toBe("90.55");

    // Short: same buffer => liq = $109.45
    const shortRes = validatePerpsOrder(
      { symbol: "SOL", side: "short", collateralUsd: "100", leverage: 10 },
      market,
      cfg,
      NOW,
    );
    expect(shortRes.ok).toBe(true);
    if (!shortRes.ok) throw new Error("expected ok");
    expect(shortRes.preview.estLiquidationPriceUsd).toBe("109.45");
  });

  it("refuses disabled perps, disallowed venues, stale snapshots, missing fees, and guardrail breaches", () => {
    const m = makeMarket();
    const o = { symbol: "SOL", side: "long" as const, collateralUsd: "100", leverage: 5 };
    const cfg = baseConfig();
    const v = validatePerpsOrder;
    const cases = [
      [v(o, m, baseConfig({ perpsEnabled: false }), NOW), "perps_disabled"],
      [v(o, m, baseConfig({ allowedVenues: ["phoenix"] }), NOW), "venue_not_allowed"],
      [v(o, makeMarket({ observedAt: unixMs(NOW - 61_000) }), cfg, NOW), "stale_market"],
      [v(o, makeMarket({ takerFeeBps: null }), cfg, NOW), "fee_unknown"],
      [v({ ...o, collateralUsd: "0" }, m, cfg, NOW), "invalid_collateral"],
      [
        v({ ...o, leverage: 12 }, m, baseConfig({ maxLeverage: 10 }), NOW),
        "leverage_exceeds_config",
      ],
      [
        v({ ...o, leverage: 8 }, makeMarket({ maxLeverage: 5 }), cfg, NOW),
        "leverage_exceeds_market",
      ],
      [v({ ...o, collateralUsd: "1000", leverage: 6 }, m, cfg, NOW), "notional_exceeds_max"],
      [
        v(
          { ...o, collateralUsd: "2", leverage: 2 },
          makeMarket({ minNotionalUsd: "10" }),
          cfg,
          NOW,
        ),
        "notional_below_min",
      ],
    ] as const;
    for (const [res, code] of cases) expect(res).toMatchObject({ ok: false, code });
  });
});

const OMNI_FIXTURES: Readonly<Record<string, string>> = {
  hyperliquid:
    '[{"universe":[{"name":"SOL","maxLeverage":20}]},[{"markPx":"100.1","oraclePx":"100.1","funding":"0.00001","openInterest":"800000"}]]',
  "orderly.org/v1/public/futures":
    '{"data":{"rows":[{"symbol":"PERP_SOL_USDC","mark_price":100.25,"index_price":100.2,"est_funding_rate":0.0001,"open_interest":50000}]}}',
  "orderly.org/v1/public/info":
    '{"data":{"rows":[{"symbol":"PERP_SOL_USDC","base_imr":0.05,"base_mmr":0.025,"min_notional":10,"funding_period":8}]}}',
  orderBookDetails:
    '{"order_book_details":[{"market_id":2,"symbol":"SOL","market_type":"perp","status":"active","mark_price":"100.05","index_price":"100.05","min_initial_margin_fraction":500,"maintenance_margin_fraction":250,"taker_fee":"0.0002","open_interest_usd":"50000000","min_quote_amount":"10"}]}',
  "funding-rates":
    '{"funding_rates":[{"exchange":"lighter","market_id":2,"symbol":"SOL","rate":0.00008}]}',
  premiumIndex:
    '[{"symbol":"SOLUSDT","markPrice":"100.15","indexPrice":"100.15","lastFundingRate":"0.0001"}]',
  exchangeInfo:
    '{"symbols":[{"symbol":"SOLUSDT","baseAsset":"SOL","quoteAsset":"USDT","contractType":"PERPETUAL","status":"TRADING","requiredMarginPercent":"5","maintMarginPercent":"2.5","filters":[{"filterType":"MIN_NOTIONAL","notional":"5"}]}]}',
  "backpack.exchange/api/v1/markets":
    '[{"symbol":"SOL_USDC_PERP","baseSymbol":"SOL","quoteSymbol":"USDC","marketType":"PERP","orderBookState":"Open","visible":true,"fundingInterval":3600000,"imfFunction":{"base":"0.02"},"mmfFunction":{"base":"0.0135"}}]',
  "backpack.exchange/api/v1/markPrices":
    '[{"symbol":"SOL_USDC_PERP","markPrice":"100.12","indexPrice":"100.12","fundingRate":"0.0000125"}]',
  "backpack.exchange/api/v1/openInterest": '[{"symbol":"SOL_USDC_PERP","openInterest":"50000"}]',
  "bullet.xyz/fapi/v1/exchangeInfo":
    '{"symbols":[{"symbol":"SOL-USD","status":"TRADING","baseAsset":"SOL","quoteAsset":"USD","takerFeeBps":["3"],"filters":[{"filterType":"LOT_SIZE","stepSize":"0.01"}]}]}',
  "bullet.xyz/fapi/v1/premiumIndex":
    '[{"symbol":"SOL-USD","markPrice":"100.3","indexPrice":"100.3","lastFundingRate":"0.00004"}]',
  "imperial.trade/api/v1/armada/orderbook?asset=SOL":
    '{"venueReachable":true,"halt":{"halted":false},"bids":[{"price":100.28,"size":10}],"asks":[{"price":100.32,"size":10}],"stats":{"markPrice":100.3,"indexPrice":100.3,"fundingRate1hPct":0.004}}',
  "velocity.exchange/stats/markets":
    '{"markets":[{"symbol":"SOL-PERP","baseAsset":"SOL","marketType":"perp","markPrice":100.3,"oraclePrice":100.3,"fundingRate24h":0.00096,"openInterest":{"long":10000,"short":9000},"fees":{"taker":0.0003},"limits":{"leverage":{"max":20}}}]}',
};

describe("perps/routes", () => {
  function setup(
    opts: {
      perpsEnabled?: boolean;
      failAll?: boolean;
      failPhoenix?: boolean;
      includeOmnichain?: boolean;
    } = {},
  ) {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const pac = samplePacifica();

    const fetchFn: typeof fetch = async (input) => {
      if (opts.failAll) return new Response("down", { status: 503 });
      const url = String(input);
      if (url.includes("pacifica") && url.endsWith("/info")) return okJson(pac.info);
      if (url.endsWith("/info/prices")) return okJson(pac.prices);
      if (url.endsWith("/info/fees")) return okJson(pac.fees);
      if (url.includes("phoenix")) {
        return opts.failPhoenix ? new Response("down", { status: 503 }) : okJson(samplePhoenix());
      }
      if (url.includes("jup.ag")) return okJson(sampleJupiter());
      if (url.includes("gmxapi")) return okJson(sampleGmtrade());
      if (url.includes("bulk.trade") && url.endsWith("/exchangeInfo")) {
        return okJson([
          {
            symbol: "SOL-USD",
            baseAsset: "SOL",
            quoteAsset: "USD",
            status: "TRADING",
            minNotional: 10,
            maxLeverage: 20,
          },
        ]);
      }
      if (url.includes("bulk.trade") && url.includes("/ticker/SOL-USD")) {
        return okJson({
          symbol: "SOL-USD",
          markPrice: 100.25,
          oraclePrice: 100.25,
          openInterest: 10000,
          fundingRate: 0.00003,
        });
      }
      if (
        opts.includeOmnichain ||
        url.includes("bullet.xyz") ||
        url.includes("imperial.trade") ||
        url.includes("velocity.exchange")
      ) {
        const hit = Object.entries(OMNI_FIXTURES).find(([needle]) => url.includes(needle));
        if (hit !== undefined) return new Response(hit[1], { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const venues = createPerpsVenueRegistry({
      fetchFn,
      clock,
      jupiterPerpsUrl: "https://perps.jup.ag/v1/market-stats",
      orderlyEnabled: opts.includeOmnichain ?? false,
    });
    const config = baseConfig({
      perpsEnabled: opts.perpsEnabled ?? true,
      allowedVenues: opts.includeOmnichain
        ? [...ALL_PERPS_VENUES]
        : [...SOLANA_NATIVE_PERPS_VENUES],
    });
    const app = routeHarness(createPerpsRoutes({ venues, config }), { clock, log, timers });
    return { app };
  }

  it("serves GET /api/v1/perps/markets grouped by symbol and handles partial/full outages", async () => {
    const partial = setup({ failPhoenix: true });
    const res = await partial.app.fetch("/api/v1/perps/markets");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      marketsBySymbol: Record<string, PerpsMarket[]>;
      venues: { venue: string; ok: boolean }[];
    };
    expect(body.marketsBySymbol["SOL"]?.map((m) => m.venue)).toEqual([
      "pacifica",
      "jupiter_perps",
      "gmtrade",
      "bulk",
      "bullet",
      "imperial",
      "velocity",
    ]);
    expect(body.venues.find((v) => v.venue === "phoenix")?.ok).toBe(false);

    const outage = setup({ failAll: true });
    const failRes = await outage.app.fetch("/api/v1/perps/markets");
    expect(failRes.status).toBe(502);
  });

  it("computes ranked previews on POST /api/v1/perps/preview and enforces guardrails", async () => {
    const { app } = setup();
    const res = await app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      previews: {
        venue: string;
        sizeUsd: string;
        estimatedFeeUsd: string;
        fundingHourlyBps: number | null;
        carry24hUsd: string | null;
        savingsBpsVsNext: number | null;
      }[];
      guardrails: { perpsEnabled: boolean; maxLeverage: number; maxNotionalUsd: number };
    };
    expect(body.previews).toHaveLength(8);
    expect(body.previews[0]?.venue).toBe("phoenix");
    expect(body.previews.map((p) => p.venue)).toEqual(
      expect.arrayContaining(["bullet", "imperial", "velocity"]),
    );
    expect(body.previews[0]?.sizeUsd).toBe("500");
    expect(body.previews[0]?.estimatedFeeUsd).toBe("0.175");
    expect(body.previews[0]?.fundingHourlyBps).toBe(0.2);
    expect(body.previews[0]?.carry24hUsd).toBe("0.24");
    expect(body.previews[0]?.savingsBpsVsNext).toBeGreaterThan(0);
    expect(body.previews[1]?.savingsBpsVsNext).toBeNull();
    expect(body.guardrails).toMatchObject({
      perpsEnabled: true,
      maxLeverage: 10,
      maxNotionalUsd: 5_000,
    });
    const refused = await app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "1000",
        leverage: 10,
      }),
    );
    expect(refused.status).toBe(422);
    const disabled = setup({ perpsEnabled: false });
    const disabledRes = await disabled.app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
      }),
    );
    expect(disabledRes.status).toBe(503);
  });

  it("lists and ranks all 13 Solana-native and omnichain venues on /markets and /preview", async () => {
    const { app } = setup({ includeOmnichain: true });
    const mRes = await app.fetch("/api/v1/perps/markets");
    expect(mRes.status).toBe(200);
    const mBody = (await mRes.json()) as {
      marketsBySymbol: Record<string, PerpsMarket[]>;
      venues: { venue: string; ok: boolean }[];
    };
    expect(mBody.venues).toHaveLength(ALL_PERPS_VENUES.length);
    expect(mBody.venues.every((v) => v.ok)).toBe(true);
    expect(mBody.marketsBySymbol["SOL"]?.map((m) => m.venue)).toEqual([...ALL_PERPS_VENUES]);

    const pRes = await app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
      }),
    );
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as { previews: { venue: string }[]; refusals: unknown[] };
    expect(pBody.refusals).toHaveLength(0);
    expect(pBody.previews).toHaveLength(13);
    expect(pBody.previews[0]?.venue).toBe("lighter");
    expect(pBody.previews[pBody.previews.length - 1]?.venue).toBe("pacifica");
  });
});
