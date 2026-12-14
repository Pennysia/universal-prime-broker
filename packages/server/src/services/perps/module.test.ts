import { parseConfig } from "@upb/config/parse";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness } from "../../http/testing";
import { createRuntimeAdminConfig } from "../../infra/ops/runtime-config";
import {
  createLivePerpsConfig,
  createPerpsConfigGetter,
  DEFAULT_PERPS_MAX_LEVERAGE,
  DEFAULT_PERPS_MAX_NOTIONAL_USD,
  perpsConfigFromRules,
} from "./module";
import { createPerpsRoutes, PERPS_PREVIEW_PATH } from "./routes";
import type { PerpsMarket } from "./types";
import type { PerpsVenueRegistry } from "./venues";

function mockMarket(now: ReturnType<typeof unixMs>): PerpsMarket {
  return {
    symbol: "SOL",
    venue: "pacifica",
    markPriceUsd: "150.00",
    indexPriceUsd: "150.00",
    fundingRateHourlyBps: 0.5,
    openInterestUsd: "10000000",
    maxLeverage: 50,
    minNotionalUsd: "10",
    takerFeeBps: 5,
    maintenanceMarginBps: 200,
    observedAt: now,
    source: { venue: "pacifica", endpoint: "/markets" },
  };
}

describe("live perps enforcement via RuntimeAdminConfig", () => {
  it("maps rules to PerpsGuardrailConfig and fails closed when all venues are paused", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const live = createLivePerpsConfig(runtime);
    expect(live.perpsEnabled).toBe(false);
    expect(live.maxLeverage).toBe(DEFAULT_PERPS_MAX_LEVERAGE);
    expect(live.maxNotionalUsd).toBe(DEFAULT_PERPS_MAX_NOTIONAL_USD);
    expect(live.allowedVenues).toContain("pacifica");

    runtime.patch(
      {
        perpsEnabled: true,
        perpsAllowedVenues: [],
        perpsMaxLeverage: 8,
        perpsMaxNotionalUsd: 5000,
      },
      "ops",
      unixMs(1_760_000_000_000),
    );
    expect(live.perpsEnabled).toBe(true);
    expect(live.allowedVenues).toEqual([]);
    expect(live.maxLeverage).toBe(8);
    expect(live.maxNotionalUsd).toBe(5000);
    expect(perpsConfigFromRules(runtime.getRules())).toEqual({
      perpsEnabled: true,
      allowedVenues: [],
      maxLeverage: 8,
      maxNotionalUsd: 5000,
    });
  });

  it("enforces live perpsEnabled, perpsAllowedVenues, perpsMaxLeverage, and perpsMaxNotionalUsd on preview route", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const venues: PerpsVenueRegistry = {
      listAll: async () => [{ ok: true, venue: "pacifica", markets: [mockMarket(clock.now())] }],
      fetchVenue: async () => ({ ok: true, venue: "pacifica", markets: [mockMarket(clock.now())] }),
    };
    const routes = createPerpsRoutes({
      venues,
      config: createPerpsConfigGetter(runtime),
    });
    const previewRoute = routes.find((r) => r.path === PERPS_PREVIEW_PATH);
    expect(previewRoute).toBeDefined();
    if (previewRoute === undefined) return;
    const app = routeHarness(previewRoute, { clock, log, timers: fakeTimers(clock) });
    const req = (body: Record<string, unknown>) => jsonPost(PERPS_PREVIEW_PATH, body);

    // 1. Disabled by default -> 503 unavailable
    const disabled = await app.fetch(
      req({ symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5, venue: "pacifica" }),
    );
    expect(disabled.status).toBe(503);
    expect(await errorCode(disabled)).toBe("unavailable");

    // 2. Enable perps live -> 200 OK
    runtime.patch(
      { perpsEnabled: true, perpsMaxLeverage: 10, perpsMaxNotionalUsd: 1000 },
      "ops",
      clock.now(),
    );
    const okRes = await app.fetch(
      req({ symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5, venue: "pacifica" }),
    );
    expect(okRes.status).toBe(200);

    // 3. Exceed live leverage cap -> 422 policy_refused
    const overLev = await app.fetch(
      req({ symbol: "SOL", side: "long", collateralUsd: "50", leverage: 15, venue: "pacifica" }),
    );
    expect(overLev.status).toBe(422);
    expect(await errorCode(overLev)).toBe("policy_refused");

    // 4. Exceed live notional cap ($1000) -> 422 policy_refused
    const overNotional = await app.fetch(
      req({ symbol: "SOL", side: "long", collateralUsd: "500", leverage: 5, venue: "pacifica" }),
    );
    expect(overNotional.status).toBe(422);
    expect(await errorCode(overNotional)).toBe("policy_refused");

    // 5. Pause pacifica venue live -> 422 policy_refused
    runtime.toggleSource("pacifica", true, "perps", "ops", clock.now());
    const pausedVenue = await app.fetch(
      req({ symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5, venue: "pacifica" }),
    );
    expect(pausedVenue.status).toBe(422);
    expect(await errorCode(pausedVenue)).toBe("policy_refused");
  });
});
