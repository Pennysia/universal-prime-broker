/**
 * Institutional Desk public HTTP routes (all `access: "public"`, memory-only SWR <= 24 h):
 * - GET /api/v1/market/treasuries?coin=solana|bitcoin|ethereum (Demo+, SWR 2 h)
 * - GET /api/v1/market/rwas (Demo+, SWR 30 m)
 * - GET /api/v1/perps/underlyings (Analyst+, SWR 5 m; fails closed with tier notice)
 */
import { TREASURY_COINS, type TreasuryCoin } from "@upb/coingecko/endpoints/treasuries";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import { buildRwasResponse, buildTreasuriesResponse } from "./institutional-logic";
import { buildPerpsUnderlyingsResponse } from "./institutional-perps-logic";
import {
  type InstitutionalRoutesDeps,
  PERPS_UNDERLYINGS_PATH,
  type PerpsUnderlyingsRouteResponse,
  RWAS_PATH,
  type RwasRouteResponse,
  TREASURIES_PATH,
  TREASURY_COIN_SYMBOL,
  type TreasuriesRouteResponse,
} from "./institutional-types";

const COIN_SET: ReadonlySet<string> = new Set(TREASURY_COINS);

const TREASURIES_FRESH_MS = 2 * 60 * 60_000;
const TREASURIES_STALE_MS = 6 * 60 * 60_000;
const RWAS_FRESH_MS = 30 * 60_000;
const RWAS_STALE_MS = 2 * 60 * 60_000;
const UNDERLYINGS_FRESH_MS = 5 * 60_000;
const UNDERLYINGS_STALE_MS = 15 * 60_000;

interface TreasuriesQuery {
  readonly coin: TreasuryCoin;
}

const treasuriesQuerySchema: Schema<TreasuriesQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const rec = input as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (key !== "coin") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const raw = rec["coin"];
    if (raw === undefined || raw === "") {
      return { ok: true, value: { coin: "solana" } };
    }
    if (typeof raw !== "string") {
      return { ok: false, issues: ["coin must be solana, bitcoin, or ethereum"] };
    }
    const normalized = raw.trim().toLowerCase();
    if (!COIN_SET.has(normalized)) {
      return { ok: false, issues: ["coin must be solana, bitcoin, or ethereum"] };
    }
    return { ok: true, value: { coin: normalized as TreasuryCoin } };
  },
};

function unavailableTreasuries(coin: TreasuryCoin, reason: string): TreasuriesRouteResponse {
  return {
    coin,
    symbol: TREASURY_COIN_SYMBOL[coin],
    totalHoldings: null,
    totalValueUsd: null,
    pctOfTotalSupply: null,
    companies: {
      entityType: "companies",
      holderCount: 0,
      totalHoldings: null,
      totalValueUsd: null,
      pctOfTotalSupply: null,
      observedAt: null,
      reason,
    },
    governments: {
      entityType: "governments",
      holderCount: 0,
      totalHoldings: null,
      totalValueUsd: null,
      pctOfTotalSupply: null,
      observedAt: null,
      reason,
    },
    ledger: [],
    source: null,
    observedAt: null,
    reason,
  };
}

function unavailableRwas(reason: string): RwasRouteResponse {
  return {
    markets: [],
    summary: {
      totalMarkets: 0,
      solanaTradableCount: 0,
      totalMarketCapUsd: null,
      totalVolume24hUsd: null,
    },
    source: null,
    observedAt: null,
    reason,
  };
}

function unavailableUnderlyings(
  reason: string,
  tierRequired: "analyst" | null,
): PerpsUnderlyingsRouteResponse {
  return {
    underlyings: [],
    benchmarks: [],
    pennysiaVenueCount: 0,
    source: null,
    observedAt: null,
    reason,
    tierRequired,
  };
}

class ReasonError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

export function createInstitutionalRoutes(deps: InstitutionalRoutesDeps): readonly AnyRoute[] {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;

  const treasuriesCache = deps.cache.create<TreasuriesRouteResponse>(
    "market.institutional.treasuries",
    {
      freshMs: TREASURIES_FRESH_MS,
      staleMs: TREASURIES_STALE_MS,
      maxEntries: 8,
    },
  );
  const rwasCache = deps.cache.create<RwasRouteResponse>("market.institutional.rwas", {
    freshMs: RWAS_FRESH_MS,
    staleMs: RWAS_STALE_MS,
    maxEntries: 2,
  });
  const underlyingsCache = deps.cache.create<PerpsUnderlyingsRouteResponse>(
    "market.institutional.perps_underlyings",
    {
      freshMs: UNDERLYINGS_FRESH_MS,
      staleMs: UNDERLYINGS_STALE_MS,
      maxEntries: 2,
    },
  );

  const treasuriesRoute: Route<TreasuriesQuery, unknown, TreasuriesRouteResponse | Response> = {
    method: "GET",
    path: TREASURIES_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: treasuriesQuerySchema,
    cache: { maxAgeS: 300, swrS: 7200 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const { coin } = ctx.query;
      const loader = deps.coingecko.publicTreasuries;
      if (loader === undefined) {
        return json(unavailableTreasuries(coin, "unavailable"), 200, "no-store");
      }
      try {
        return await treasuriesCache.get(coin, async () => {
          const [companiesRes, governmentsRes] = await Promise.all([
            loader("companies", coin, "interactive").catch(() => ({
              ok: false as const,
              reason: "unreachable" as const,
              retryAt: null,
            })),
            loader("governments", coin, "interactive").catch(() => ({
              ok: false as const,
              reason: "unreachable" as const,
              retryAt: null,
            })),
          ]);
          const combined = buildTreasuriesResponse(coin, companiesRes, governmentsRes);
          if (combined.source === null) {
            throw new ReasonError(combined.reason ?? "unreachable");
          }
          return combined;
        });
      } catch (err) {
        const reason = err instanceof ReasonError ? err.reason : "unreachable";
        return json(unavailableTreasuries(coin, reason), 200, "no-store");
      }
    },
  };

  const rwasRoute: Route<unknown, unknown, RwasRouteResponse | Response> = {
    method: "GET",
    path: RWAS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 1800 },
    deadlineMs: 10_000,
    async handler() {
      const loader = deps.coingecko.rwaMarkets;
      if (loader === undefined) {
        return json(unavailableRwas("unavailable"), 200, "no-store");
      }
      try {
        return await rwasCache.get("all", async () => {
          const res = await loader("interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }));
          if (!res.ok) throw new ReasonError(res.reason);
          return buildRwasResponse(res.value.markets, tokens, res.value.observedAt);
        });
      } catch (err) {
        const reason = err instanceof ReasonError ? err.reason : "unreachable";
        return json(unavailableRwas(reason), 200, "no-store");
      }
    },
  };

  const perpsUnderlyingsRoute: Route<unknown, unknown, PerpsUnderlyingsRouteResponse | Response> = {
    method: "GET",
    path: PERPS_UNDERLYINGS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 300 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const loader = deps.coingecko.derivativesUnderlyings;
      if (loader === undefined) {
        return json(unavailableUnderlyings("unavailable", "analyst"), 200, "no-store");
      }
      try {
        return await underlyingsCache.get("all", async () => {
          const [cgRes, localMarkets] = await Promise.all([
            loader("interactive").catch(() => ({
              ok: false as const,
              reason: "unreachable" as const,
              retryAt: null,
            })),
            deps.listPerpMarkets !== undefined
              ? deps.listPerpMarkets(ctx.signal).catch(() => [])
              : Promise.resolve([]),
          ]);
          if (!cgRes.ok) throw new ReasonError(cgRes.reason);
          return buildPerpsUnderlyingsResponse(
            cgRes.value.underlyings,
            localMarkets,
            cgRes.value.observedAt,
          );
        });
      } catch (err) {
        const reason = err instanceof ReasonError ? err.reason : "unreachable";
        const tierRequired = reason === "plan_error" ? "analyst" : null;
        return json(unavailableUnderlyings(reason, tierRequired), 200, "no-store");
      }
    },
  };

  return [treasuriesRoute, rwasRoute, perpsUnderlyingsRoute];
}
