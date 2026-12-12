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
import type { PerpsGuardrailConfig, PerpsMarket } from "./types";
import { createPerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_760_000_000_000);

function samplePacifica() {
  return {
    info: {
      success: true,
      data: [
        {
          symbol: "SOL",
          tick_size: "0.01",
          lot_size: "0.1",
          max_leverage: 20,
          min_order_size: "10",
          max_order_size: "500000",
        },
      ],
    },
    prices: {
      success: true,
      data: [
        {
          symbol: "SOL",
          mark: "100.5",
          oracle: "100.4",
          funding: "0.0000125",
          next_funding: "0.0000125",
          open_interest: "500000",
        },
      ],
    },
    fees: {
      success: true,
      data: [{ level: 0, taker_fee_rate: "0.0004" }],
    },
  };
}

function samplePhoenix() {
  return {
    markets: [
      {
        symbol: "SOL",
        marketStatus: "active",
        takerFee: 0.00035,
        leverageTiers: [{ maxLeverage: 15, maxSizeBaseLots: 100000 }],
        riskFactors: { maintenanceBps: 200 },
        fundingIntervalSeconds: 3600,
        minNotionalUsd: "10",
        statsSnapshot: {
          markPrice: "100.2",
          indexPrice: "100.4",
          fundingRatePercentage: "0.002",
          openInterestUsd: "40000000",
        },
      },
    ],
  };
}

function sampleJupiter() {
  return {
    markets: [
      {
        symbol: "SOL-PERP",
        markPrice: "100.3",
        indexPrice: "100.4",
        fundingRateHourlyBps: 0.45,
        openInterestUsd: "120000000",
        maxLeverage: 50,
        minNotionalUsd: "10",
        takerFeeBps: 6,
        maintenanceMarginBps: 100,
      },
    ],
  };
}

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
        return new Response("not json{{{", { status: 200 });
      },
    });

    const results = await registry.listAll(new AbortController().signal);
    expect(results).toEqual([
      { ok: false, venue: "pacifica", reason: "unreachable" },
      { ok: false, venue: "phoenix", reason: "rate_limited" },
      { ok: false, venue: "jupiter_perps", reason: "bad_response" },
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
        return new Response(JSON.stringify(sampleJupiter()), { status: 200 });
      },
    });

    const pending = registry.listAll(new AbortController().signal);
    // Let fast venues (pacifica, jupiter_perps) finish Response.json() before firing phoenix's hung timer.
    await new Promise<void>((r) => setImmediate(r));
    timers.tick(2_000);
    const first = await pending;
    expect(first.find((r) => r.venue === "pacifica")?.ok).toBe(true);
    expect(first.find((r) => r.venue === "jupiter_perps")?.ok).toBe(true);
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
    const market = makeMarket();
    const order = { symbol: "SOL", side: "long" as const, collateralUsd: "100", leverage: 5 };

    expect(
      validatePerpsOrder(order, market, baseConfig({ perpsEnabled: false }), NOW),
    ).toMatchObject({ ok: false, code: "perps_disabled" });

    expect(
      validatePerpsOrder(order, market, baseConfig({ allowedVenues: ["phoenix"] }), NOW),
    ).toMatchObject({ ok: false, code: "venue_not_allowed" });

    expect(
      validatePerpsOrder(
        order,
        makeMarket({ observedAt: unixMs(NOW - 61_000) }),
        baseConfig(),
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "stale_market" });

    expect(
      validatePerpsOrder(order, makeMarket({ takerFeeBps: null }), baseConfig(), NOW),
    ).toMatchObject({ ok: false, code: "fee_unknown" });

    expect(
      validatePerpsOrder({ ...order, collateralUsd: "0" }, market, baseConfig(), NOW),
    ).toMatchObject({ ok: false, code: "invalid_collateral" });

    expect(
      validatePerpsOrder({ ...order, leverage: 12 }, market, baseConfig({ maxLeverage: 10 }), NOW),
    ).toMatchObject({ ok: false, code: "leverage_exceeds_config" });

    expect(
      validatePerpsOrder(
        { ...order, leverage: 8 },
        makeMarket({ maxLeverage: 5 }),
        baseConfig({ maxLeverage: 10 }),
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "leverage_exceeds_market" });

    expect(
      validatePerpsOrder(
        { ...order, collateralUsd: "1000", leverage: 6 },
        market,
        baseConfig({ maxNotionalUsd: 5_000 }),
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "notional_exceeds_max" });

    expect(
      validatePerpsOrder(
        { ...order, collateralUsd: "2", leverage: 2 },
        makeMarket({ minNotionalUsd: "10" }),
        baseConfig(),
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "notional_below_min" });
  });
});

describe("perps/routes", () => {
  function setup(opts: { perpsEnabled?: boolean; failAll?: boolean; failPhoenix?: boolean } = {}) {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const pac = samplePacifica();

    const fetchFn: typeof fetch = async (input) => {
      if (opts.failAll) return new Response("down", { status: 503 });
      const url = String(input);
      if (url.endsWith("/info")) return new Response(JSON.stringify(pac.info), { status: 200 });
      if (url.endsWith("/info/prices"))
        return new Response(JSON.stringify(pac.prices), { status: 200 });
      if (url.endsWith("/info/fees"))
        return new Response(JSON.stringify(pac.fees), { status: 200 });
      if (url.includes("phoenix")) {
        if (opts.failPhoenix) return new Response("down", { status: 503 });
        return new Response(JSON.stringify(samplePhoenix()), { status: 200 });
      }
      if (url.includes("jup.ag")) {
        return new Response(JSON.stringify(sampleJupiter()), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const venues = createPerpsVenueRegistry({
      fetchFn,
      clock,
      jupiterPerpsUrl: "https://perps.jup.ag/v1/market-stats",
    });
    const config = baseConfig({ perpsEnabled: opts.perpsEnabled ?? true });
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
    expect(body.marketsBySymbol["SOL"]?.map((m) => m.venue)).toEqual(["pacifica", "jupiter_perps"]);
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
        entryPriceUsd: string;
        sizeUsd: string;
        estimatedFeeUsd: string;
        fundingHourlyBps: number | null;
        carry24hUsd: string | null;
        savingsBpsVsNext: number | null;
      }[];
      refusals: unknown[];
      guardrails: { perpsEnabled: boolean; maxLeverage: number; maxNotionalUsd: number };
    };
    expect(body.previews).toHaveLength(3);
    // Ranked lowest all-in cost first for a long: phoenix < jupiter_perps < pacifica
    expect(body.previews.map((p) => p.venue)).toEqual(["phoenix", "jupiter_perps", "pacifica"]);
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

    // Guardrail breach returns 422 policy_refused
    const refused = await app.fetch(
      jsonPost("/api/v1/perps/preview", {
        symbol: "SOL",
        side: "long",
        collateralUsd: "1000",
        leverage: 10,
      }),
    );
    expect(refused.status).toBe(422);

    // Disabled perps returns 503 unavailable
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
});
