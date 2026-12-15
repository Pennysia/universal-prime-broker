/**
 * Extended CoinGecko Pro intelligence, market health, ecosystem universe, and token profile routes:
 * - GET /api/v1/market/intelligence
 * - GET /api/v1/market/health (?scope=global|solana|rwa&industry=&submarket=)
 * - GET /api/v1/tokens/universe (?q=&limit=200)
 * - GET /api/v1/tokens/:key/profile
 * Every route declares `access: "public"` and validates parameters strictly.
 */
import { isValidCategorySlug } from "@upb/coingecko/endpoints/market-health";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import {
  createCalendarLoader,
  type MarketCalendarResponse,
  type TokenEventsResponse,
} from "./calendar";
import { createFundamentalsLoader } from "./fundamentals";
import { createFundamentalsRoute } from "./fundamentals-route";
import { createMarketHealthLoader, type MarketHealthQuery } from "./health";
import { isKnownIndustry } from "./health-taxonomy";
import type { MarketHealthScope, MarketHealthWire } from "./health-types";
import { createIntelligenceLoader, type MarketIntelligenceResponse } from "./intelligence";
import { createProfileLoader, type TokenProfileResponse } from "./profile";
import {
  createUniverseLoader,
  type PerpMaxLeverageMapLoader,
  type PerpVenuesMapLoader,
  type TokenUniverseResponse,
} from "./universe";

export interface UniverseQuery {
  q?: string;
  limit: number;
}

const universeQuerySchema: Schema<UniverseQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const rec = input as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (key !== "q" && key !== "limit") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawQ = rec["q"];
    let q: string | undefined;
    if (rawQ !== undefined) {
      if (typeof rawQ !== "string" || rawQ.length > 80) {
        return { ok: false, issues: ["q must be a string up to 80 characters"] };
      }
      q = rawQ.trim();
    }
    const rawLimit = rec["limit"];
    let limit = 1000;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^\d{1,4}$/.test(rawLimit)) {
        return { ok: false, issues: ["limit must be an integer between 1 and 1000"] };
      }
      const parsed = Number.parseInt(rawLimit, 10);
      if (parsed < 1 || parsed > 1000) {
        return { ok: false, issues: ["limit must be between 1 and 1000"] };
      }
      limit = parsed;
    }
    return { ok: true, value: { ...(q !== undefined ? { q } : {}), limit } };
  },
};

const VALID_HEALTH_SCOPES = new Set<MarketHealthScope>(["global", "solana", "rwa"]);

const healthQuerySchema: Schema<MarketHealthQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const rec = input as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (key !== "scope" && key !== "industry" && key !== "submarket") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    let scope: MarketHealthScope = "global";
    const rawScope = rec["scope"];
    if (rawScope !== undefined && rawScope !== "") {
      if (typeof rawScope !== "string" || !VALID_HEALTH_SCOPES.has(rawScope as MarketHealthScope)) {
        return { ok: false, issues: ["scope must be global, solana, or rwa"] };
      }
      scope = rawScope as MarketHealthScope;
    }
    let industry: string | null = null;
    const rawInd = rec["industry"];
    if (rawInd !== undefined && rawInd !== "") {
      if (typeof rawInd !== "string" || !isKnownIndustry(rawInd.trim())) {
        return { ok: false, issues: ["unknown industry identifier"] };
      }
      industry = rawInd.trim();
    }
    let submarket: string | null = null;
    const rawSub = rec["submarket"];
    if (rawSub !== undefined && rawSub !== "") {
      if (typeof rawSub !== "string" || !isValidCategorySlug(rawSub.trim())) {
        return { ok: false, issues: ["submarket must be a lowercase category slug"] };
      }
      submarket = rawSub.trim();
    }
    return { ok: true, value: { scope, industry, submarket } };
  },
};

export interface MarketProRoutesDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      | "coinMarkets"
      | "categoryMarkets"
      | "globalMarket"
      | "defiMarket"
      | "trending"
      | "topMovers"
      | "categories"
      | "news"
      | "coinNews"
      | "marketNewsFeed"
      | "newCoinsList"
      | "guides"
      | "trendingSolanaPools"
      | "coinProfile"
      | "coinSupplyBreakdown"
      | "solanaPlatformIndex"
      | "solanaEcosystem"
      | "solanaTokenInfo"
    >
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly fetch?: FetchFn;
  readonly tokensXyzApiKey?: Secret | null;
  readonly getPerpVenues?: PerpVenuesMapLoader;
  readonly getPerpMaxLeverage?: PerpMaxLeverageMapLoader;
}

export function createMarketProRoutes(deps: MarketProRoutesDeps): readonly AnyRoute[] {
  const common = {
    coingecko: deps.coingecko,
    cache: deps.cache,
    clock: deps.clock,
    ...(deps.tokens === undefined ? {} : { tokens: deps.tokens }),
  };
  const intelligence = createIntelligenceLoader({
    ...common,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
  });
  const universe = createUniverseLoader({
    ...common,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    ...(deps.tokensXyzApiKey === undefined ? {} : { tokensXyzApiKey: deps.tokensXyzApiKey }),
    ...(deps.getPerpVenues === undefined ? {} : { getPerpVenues: deps.getPerpVenues }),
    ...(deps.getPerpMaxLeverage === undefined
      ? {}
      : { getPerpMaxLeverage: deps.getPerpMaxLeverage }),
  });
  const profile = createProfileLoader({ ...common, universe });
  const health = createMarketHealthLoader({ ...common, universe });
  const calendar = createCalendarLoader({ ...common, universe });
  const fundamentals = createFundamentalsLoader({
    ...common,
    universe,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
  });

  const intelligenceRoute: Route<unknown, unknown, MarketIntelligenceResponse | Response> = {
    method: "GET",
    path: "/api/v1/market/intelligence",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 300 },
    deadlineMs: 12_000,
    async handler() {
      const data = await intelligence.load();
      if (data.source === null) return json(data, 200, "no-store");
      return data;
    },
  };

  const healthRoute: Route<MarketHealthQuery, unknown, MarketHealthWire | Response> = {
    method: "GET",
    path: "/api/v1/market/health",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 300 },
    query: healthQuerySchema,
    deadlineMs: 12_000,
    async handler(ctx) {
      const data = await health.load(ctx.query, ctx.signal);
      if (data.source === null) return json(data, 200, "no-store");
      return data;
    },
  };

  const universeRoute: Route<UniverseQuery, unknown, TokenUniverseResponse> = {
    method: "GET",
    path: "/api/v1/tokens/universe",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 300 },
    query: universeQuerySchema,
    deadlineMs: 12_000,
    async handler(ctx) {
      return universe.load({
        ...(ctx.query.q === undefined ? {} : { q: ctx.query.q }),
        limit: ctx.query.limit,
        signal: ctx.signal,
      });
    },
  };

  const profileRoute: Route<unknown, unknown, TokenProfileResponse> = {
    method: "GET",
    path: "/api/v1/tokens/:key/profile",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const rawKey = ctx.params["key"];
      if (rawKey === undefined || rawKey.trim().length === 0 || rawKey.length > 128) {
        throw new ApiError("bad_request", "invalid token key", { reason: "key" });
      }
      const data = await profile.load(rawKey, ctx.signal);
      if (data === null) {
        throw new ApiError("not_found", "token not found", { reason: "token" });
      }
      return data;
    },
  };

  const calendarRoute: Route<unknown, unknown, MarketCalendarResponse | Response> = {
    method: "GET",
    path: "/api/v1/market/calendar",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 12_000,
    async handler() {
      const data = await calendar.loadMarket();
      if (data.source === null) return json(data, 200, "no-store");
      return data;
    },
  };

  const tokenEventsRoute: Route<unknown, unknown, TokenEventsResponse | Response> = {
    method: "GET",
    path: "/api/v1/tokens/:key/events",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 180, swrS: 900 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const rawKey = ctx.params["key"];
      if (rawKey === undefined || rawKey.trim().length === 0 || rawKey.length > 128) {
        throw new ApiError("bad_request", "invalid token key", { reason: "key" });
      }
      const data = await calendar.loadToken(rawKey);
      if (data.source === null) return json(data, 200, "no-store");
      return data;
    },
  };

  return [
    intelligenceRoute,
    healthRoute,
    universeRoute,
    profileRoute,
    calendarRoute,
    tokenEventsRoute,
    createFundamentalsRoute(fundamentals),
  ];
}
