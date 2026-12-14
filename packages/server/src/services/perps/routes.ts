/**
 * Solana Perps HTTP routes (`access: "public"`):
 * - GET  /api/v1/perps/markets — all live venue markets side by side, grouped by symbol
 * - GET  /api/v1/perps/book    — live L2 consolidated/per-venue orderbook (?symbol=<SYM>[&venue=])
 * - GET  /api/v1/perps/account — wallet perp account & positions (?wallet=<ON_CURVE_WALLET>)
 * - POST /api/v1/perps/preview — ranked order previews with savingsBpsVsNext & guardrails
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { PerpsAccountLoader } from "./account";
import { rankAndAnnotatePreviews, summarizeGuardrails, validatePerpsOrder } from "./guardrails";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import { type L2PerpsVenueId, normalizeBookSymbol, type PerpsOrderbookLoader } from "./orderbook";
import {
  ALL_PERPS_VENUES,
  L2_PERPS_VENUES,
  PERPS_VENUE_ACTIONS,
  type PerpsMarket,
  type PerpsOrderInput,
  type PerpsOrderPreview,
  type PerpsRefusalCode,
  type PerpsVenueId,
} from "./types";
import type { PerpsVenueRegistry } from "./venues";

export const PERPS_MARKETS_PATH = "/api/v1/perps/markets";
export const PERPS_BOOK_PATH = "/api/v1/perps/book";
export const PERPS_ACCOUNT_PATH = "/api/v1/perps/account";
export const PERPS_PREVIEW_PATH = "/api/v1/perps/preview";

const MAX_BODY_BYTES = 2_048;
const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const VALID_VENUES: ReadonlySet<string> = new Set<PerpsVenueId>(ALL_PERPS_VENUES);
const VALID_L2_VENUES: ReadonlySet<string> = new Set<L2PerpsVenueId>(L2_PERPS_VENUES);

export interface PerpsRouteDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsConfigSource;
  readonly orderbook?: PerpsOrderbookLoader;
  readonly account?: PerpsAccountLoader;
}

const BookQuerySchema: Schema<{ symbol: string; venue?: L2PerpsVenueId }> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key !== "symbol" && key !== "venue") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawSym = typeof obj["symbol"] === "string" ? obj["symbol"] : "";
    const symbol = normalizeBookSymbol(rawSym);
    if (symbol === null) {
      return { ok: false, issues: ["symbol must be 1-16 alphanumeric characters"] };
    }
    const rawVenue = obj["venue"];
    if (rawVenue !== undefined) {
      if (typeof rawVenue !== "string" || !VALID_L2_VENUES.has(rawVenue)) {
        return { ok: false, issues: [`venue must be one of: ${L2_PERPS_VENUES.join(", ")}`] };
      }
      return { ok: true, value: { symbol, venue: rawVenue as L2PerpsVenueId } };
    }
    return { ok: true, value: { symbol } };
  },
};

const AccountQuerySchema: Schema<{ wallet: string }> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key !== "wallet") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const raw = typeof obj["wallet"] === "string" ? obj["wallet"].trim() : "";
    const bytes = raw.length >= 32 && raw.length <= 44 ? base58Decode(raw) : null;
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    return { ok: true, value: { wallet: raw } };
  },
};

const PreviewBodySchema: Schema<PerpsOrderInput> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };

    const rawSymbol = typeof obj["symbol"] === "string" ? obj["symbol"].trim().toUpperCase() : "";
    if (!SYMBOL_RE.test(rawSymbol)) {
      return { ok: false, issues: ["symbol must be 1-16 uppercase alphanumeric characters"] };
    }
    const side = obj["side"];
    if (side !== "long" && side !== "short") {
      return { ok: false, issues: ["side must be 'long' or 'short'"] };
    }
    const rawCol = obj["collateralUsd"];
    const collateralUsd =
      typeof rawCol === "string"
        ? rawCol.trim()
        : typeof rawCol === "number" && Number.isFinite(rawCol)
          ? String(rawCol)
          : "";
    if (collateralUsd === "") {
      return { ok: false, issues: ["collateralUsd is required"] };
    }
    const leverage = obj["leverage"];
    if (typeof leverage !== "number" || !Number.isFinite(leverage)) {
      return { ok: false, issues: ["leverage must be a finite number"] };
    }
    const rawVenue = obj["venue"];
    let venue: PerpsVenueId | undefined;
    if (rawVenue !== undefined) {
      if (typeof rawVenue !== "string" || !VALID_VENUES.has(rawVenue)) {
        return { ok: false, issues: [`venue must be one of: ${ALL_PERPS_VENUES.join(", ")}`] };
      }
      venue = rawVenue as PerpsVenueId;
    }

    return {
      ok: true,
      value: {
        symbol: rawSymbol,
        side,
        collateralUsd,
        leverage,
        ...(venue !== undefined ? { venue } : {}),
      },
    };
  },
};

export function createPerpsRoutes(deps: PerpsRouteDeps): AnyRoute[] {
  const marketsRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: PERPS_MARKETS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 5, swrS: 25 },
    deadlineMs: 6_000,
    async handler(ctx) {
      const results = await deps.venues.listAll(ctx.signal);
      const marketsBySymbol: Record<string, PerpsMarket[]> = {};
      let okCount = 0;

      const venues = results.map((r) => {
        const executableActions = PERPS_VENUE_ACTIONS[r.venue];
        if (!r.ok)
          return { venue: r.venue, ok: false as const, reason: r.reason, executableActions };
        okCount++;
        for (const market of r.markets) {
          const bucket = marketsBySymbol[market.symbol] ?? [];
          bucket.push(market);
          marketsBySymbol[market.symbol] = bucket;
        }
        return { venue: r.venue, ok: true as const, count: r.markets.length, executableActions };
      });

      if (okCount === 0) {
        return errorOf("upstream_unavailable", { reason: "all_perps_venues_unavailable" });
      }
      return json({ marketsBySymbol, venues, observedAt: ctx.now }, 200, { maxAgeS: 5, swrS: 25 });
    },
  };

  const previewRoute: Route<unknown, PerpsOrderInput, Response> = {
    method: "POST",
    path: PERPS_PREVIEW_PATH,
    access: "public",
    limit: { perClient: { perMinute: 30, burst: 15 } },
    body: { schema: PreviewBodySchema, maxBytes: MAX_BODY_BYTES },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const config = resolvePerpsConfig(deps.config);
      if (!config.perpsEnabled) {
        return errorOf("unavailable", { reason: "perps_disabled" });
      }
      const targetVenues = ctx.body.venue !== undefined ? [ctx.body.venue] : config.allowedVenues;
      if (ctx.body.venue !== undefined && !config.allowedVenues.includes(ctx.body.venue)) {
        return errorOf("policy_refused", {
          code: "venue_not_allowed",
          reason: `Venue '${ctx.body.venue}' is not enabled`,
        });
      }
      if (targetVenues.length === 0) {
        return errorOf("policy_refused", {
          code: "venue_not_allowed",
          reason: "No perpetuals venues are currently enabled",
        });
      }

      const results = await deps.venues.listAll(ctx.signal, targetVenues);
      const matching: PerpsMarket[] = [];
      let venueSuccesses = 0;
      for (const r of results) {
        if (!r.ok) continue;
        venueSuccesses++;
        for (const m of r.markets) {
          if (m.symbol === ctx.body.symbol) matching.push(m);
        }
      }

      if (venueSuccesses === 0) {
        return errorOf("upstream_unavailable", { reason: "all_perps_venues_unavailable" });
      }
      if (matching.length === 0) {
        return errorOf("not_found", { reason: "market_not_found" });
      }

      const valid: PerpsOrderPreview[] = [];
      const refusals: { venue: PerpsVenueId; code: PerpsRefusalCode; reason: string }[] = [];

      for (const market of matching) {
        const res = validatePerpsOrder(ctx.body, market, config, ctx.now);
        if (res.ok) valid.push(res.preview);
        else refusals.push({ venue: market.venue, code: res.code, reason: res.reason });
      }

      const previews = rankAndAnnotatePreviews(valid);
      if (previews.length === 0 && refusals[0] !== undefined) {
        return errorOf("policy_refused", {
          code: refusals[0].code,
          reason: refusals[0].reason,
        });
      }

      return json(
        {
          previews,
          refusals,
          guardrails: summarizeGuardrails(config),
          observedAt: ctx.now,
        },
        200,
        "no-store",
      );
    },
  };

  const routes: AnyRoute[] = [marketsRoute, previewRoute];

  if (deps.orderbook !== undefined) {
    const loader = deps.orderbook;
    const bookRoute: Route<{ symbol: string; venue?: L2PerpsVenueId }, unknown, Response> = {
      method: "GET",
      path: PERPS_BOOK_PATH,
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      query: BookQuerySchema,
      cache: { maxAgeS: 3, swrS: 10 },
      deadlineMs: 6_000,
      async handler(ctx) {
        const data = await loader.load(ctx.query.symbol, ctx.query.venue, ctx.signal);
        if (data.source === null) return json(data, 200, "no-store");
        return json(data, 200, { maxAgeS: 3, swrS: 10 });
      },
    };
    routes.push(bookRoute);
  }

  if (deps.account !== undefined) {
    const loader = deps.account;
    const accountRoute: Route<{ wallet: string }, unknown, Response> = {
      method: "GET",
      path: PERPS_ACCOUNT_PATH,
      access: "public",
      limit: { perClient: { perMinute: 30, burst: 10 } },
      query: AccountQuerySchema,
      cache: "no-store",
      deadlineMs: 6_000,
      async handler(ctx) {
        const data = await loader.load(ctx.query.wallet, ctx.signal);
        if (data === null) {
          return errorOf("upstream_unavailable", { reason: "all_perps_venues_unavailable" });
        }
        return json(data, 200, "no-store");
      },
    };
    routes.push(accountRoute);
  }

  return routes;
}
