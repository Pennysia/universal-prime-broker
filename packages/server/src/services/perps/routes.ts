/**
 * Solana Perps comparison & preview HTTP routes (`access: "public"`):
 * - GET  /api/v1/perps/markets — all live venue markets side by side, grouped by symbol
 * - POST /api/v1/perps/preview — validated order previews across venues with guardrails
 */
import { parseDecimal } from "@upb/core/decimal";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import { validatePerpsOrder } from "./guardrails";
import type {
  PerpsGuardrailConfig,
  PerpsMarket,
  PerpsOrderInput,
  PerpsOrderPreview,
  PerpsRefusalCode,
  PerpsVenueId,
} from "./types";
import type { PerpsVenueRegistry } from "./venues";

export const PERPS_MARKETS_PATH = "/api/v1/perps/markets";
export const PERPS_PREVIEW_PATH = "/api/v1/perps/preview";

const MAX_BODY_BYTES = 2_048;
const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const VALID_VENUES: ReadonlySet<string> = new Set<PerpsVenueId>([
  "pacifica",
  "phoenix",
  "jupiter_perps",
]);

export interface PerpsRouteDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
}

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
        return { ok: false, issues: ["venue must be pacifica, phoenix, or jupiter_perps"] };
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

function comparePreviews(a: PerpsOrderPreview, b: PerpsOrderPreview): number {
  const pa = parseDecimal(a.entryPriceUsd, 18, "truncate");
  const pb = parseDecimal(b.entryPriceUsd, 18, "truncate");
  if (!pa.ok || !pb.ok || pa.value === pb.value) return 0;
  return a.side === "long" ? (pa.value < pb.value ? -1 : 1) : pa.value > pb.value ? -1 : 1;
}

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
        if (!r.ok) return { venue: r.venue, ok: false as const, reason: r.reason };
        okCount++;
        for (const market of r.markets) {
          const bucket = marketsBySymbol[market.symbol] ?? [];
          bucket.push(market);
          marketsBySymbol[market.symbol] = bucket;
        }
        return { venue: r.venue, ok: true as const, count: r.markets.length };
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
      if (!deps.config.perpsEnabled) {
        return errorOf("unavailable", { reason: "perps_disabled" });
      }
      const targetVenues =
        ctx.body.venue !== undefined ? [ctx.body.venue] : deps.config.allowedVenues;
      if (ctx.body.venue !== undefined && !deps.config.allowedVenues.includes(ctx.body.venue)) {
        return errorOf("policy_refused", {
          code: "venue_not_allowed",
          reason: `Venue '${ctx.body.venue}' is not enabled`,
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

      const previews: PerpsOrderPreview[] = [];
      const refusals: { venue: PerpsVenueId; code: PerpsRefusalCode; reason: string }[] = [];

      for (const market of matching) {
        const res = validatePerpsOrder(ctx.body, market, deps.config, ctx.now);
        if (res.ok) previews.push(res.preview);
        else refusals.push({ venue: market.venue, code: res.code, reason: res.reason });
      }

      previews.sort(comparePreviews);
      if (previews.length === 0 && refusals[0] !== undefined) {
        return errorOf("policy_refused", {
          code: refusals[0].code,
          reason: refusals[0].reason,
        });
      }

      return json({ previews, refusals, observedAt: ctx.now }, 200, "no-store");
    },
  };

  return [marketsRoute, previewRoute];
}
