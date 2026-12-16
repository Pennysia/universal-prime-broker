/**
 * Solana Perps HTTP routes (`access: "public"`):
 * - GET  /api/v1/perps/markets — all live venue markets side by side, grouped by symbol (+ CEX edge)
 * - GET  /api/v1/perps/book    — live L2 consolidated/per-venue orderbook (?symbol=<SYM>[&venue=])
 * - GET  /api/v1/perps/account — wallet perp account & positions (?wallet=<ON_CURVE_WALLET>)
 * - POST /api/v1/perps/preview — ranked order previews with savingsBpsVsNext, CEX edge & guardrails
 */
import type { DerivativesLoader } from "@upb/coingecko/endpoints/derivatives";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { PerpsAccountLoader } from "./account";
import type { PerpsOrderbookHub } from "./book-hub";
import type { PerpsBookStreamService } from "./book-stream";
import { annotateMarketsWithCexEdge, loadCexSnapshot } from "./cex-basis";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import type { L2PerpsVenueId, PerpsOrderbookLoader } from "./orderbook";
import { evaluatePerpsPreview, type PerpsPreviewStreamService } from "./preview-stream";
import {
  AccountQuerySchema,
  BookQuerySchema,
  PreviewBodySchema,
  PreviewQuerySchema,
} from "./route-schemas";
import {
  ALL_PERPS_VENUES,
  PERPS_VENUE_ACTIONS,
  type PerpsMarket,
  type PerpsOrderInput,
  type PerpsVenueId,
} from "./types";
import type { PerpsVenueRegistry } from "./venues";

export const PERPS_MARKETS_PATH = "/api/v1/perps/markets";
export const PERPS_BOOK_PATH = "/api/v1/perps/book";
export const PERPS_BOOK_STREAM_PATH = "/api/v1/perps/book/stream";
export const PERPS_ACCOUNT_PATH = "/api/v1/perps/account";
export const PERPS_PREVIEW_PATH = "/api/v1/perps/preview";
export const PERPS_PREVIEW_STREAM_PATH = "/api/v1/perps/preview/stream";

const MAX_BODY_BYTES = 2_048;

export interface PerpsRouteDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsConfigSource;
  readonly orderbook?: PerpsOrderbookLoader;
  readonly bookHub?: PerpsOrderbookHub;
  readonly bookStream?: PerpsBookStreamService;
  readonly previewStream?: PerpsPreviewStreamService;
  readonly account?: PerpsAccountLoader;
  readonly derivatives?: DerivativesLoader;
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
      const config = resolvePerpsConfig(deps.config);
      const allowedSet = config.perpsEnabled
        ? new Set<PerpsVenueId>(config.allowedVenues)
        : new Set<PerpsVenueId>();
      const activeTargets = ALL_PERPS_VENUES.filter((v) => allowedSet.has(v));
      const [results, cex] = await Promise.all([
        activeTargets.length > 0
          ? deps.venues.listAll(ctx.signal, activeTargets)
          : Promise.resolve([]),
        loadCexSnapshot(deps.derivatives, ctx.now),
      ]);
      const resultByVenue = new Map(results.map((r) => [r.venue, r]));
      const rawBySymbol: Record<string, PerpsMarket[]> = {};
      let okCount = 0;

      const venues = ALL_PERPS_VENUES.map((venueId) => {
        const executableActions = PERPS_VENUE_ACTIONS[venueId];
        const r = resultByVenue.get(venueId);
        if (r === undefined) {
          return {
            venue: venueId,
            ok: false as const,
            reason: "unreachable" as const,
            executableActions: [] as readonly string[],
          };
        }
        if (!r.ok) {
          return { venue: r.venue, ok: false as const, reason: r.reason, executableActions };
        }
        okCount++;
        for (const market of r.markets) {
          const bucket = rawBySymbol[market.symbol] ?? [];
          bucket.push(market);
          rawBySymbol[market.symbol] = bucket;
        }
        return { venue: r.venue, ok: true as const, count: r.markets.length, executableActions };
      });

      if (activeTargets.length > 0 && okCount === 0) {
        return errorOf("upstream_unavailable", { reason: "all_perps_venues_unavailable" });
      }
      const enriched =
        cex.observedAt !== null
          ? annotateMarketsWithCexEdge(rawBySymbol, cex.tickers, cex.observedAt, ctx.now)
          : { marketsBySymbol: rawBySymbol, cexBenchmarks: {} };
      return json(
        {
          marketsBySymbol: enriched.marketsBySymbol,
          venues,
          ...(cex.observedAt !== null
            ? { cexBenchmarks: enriched.cexBenchmarks, cexObservedAt: cex.observedAt }
            : {}),
          observedAt: ctx.now,
        },
        200,
        { maxAgeS: 5, swrS: 25 },
      );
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
      const res = await evaluatePerpsPreview(deps, ctx.body, ctx.now, ctx.signal);
      if (!res.ok) return errorOf(res.kind, res.detail);
      return json(res.payload, 200, "no-store");
    },
  };

  const routes: AnyRoute[] = [marketsRoute, previewRoute];

  if (deps.previewStream !== undefined) {
    const previewStream = deps.previewStream;
    const previewStreamRoute: Route<PerpsOrderInput, unknown, Response> = {
      method: "GET",
      path: PERPS_PREVIEW_STREAM_PATH,
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      query: PreviewQuerySchema,
      cache: "no-store",
      deadlineMs: 5_000,
      async handler(ctx) {
        return previewStream.stream(ctx, ctx.query);
      },
    };
    routes.push(previewStreamRoute);
  }

  if (deps.orderbook !== undefined) {
    const loader = deps.orderbook;
    const bookRoute: Route<{ symbol: string; venue?: L2PerpsVenueId }, unknown, Response> = {
      method: "GET",
      path: PERPS_BOOK_PATH,
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      query: BookQuerySchema,
      cache: { maxAgeS: 1, swrS: 3 },
      deadlineMs: 6_000,
      async handler(ctx) {
        const data = await loader.load(ctx.query.symbol, ctx.query.venue, ctx.signal);
        if (data.source === null) return json(data, 200, "no-store");
        return json(data, 200, { maxAgeS: 1, swrS: 3 });
      },
    };
    routes.push(bookRoute);
  }

  if (deps.bookStream !== undefined) {
    const bookStream = deps.bookStream;
    const bookStreamRoute: Route<{ symbol: string; venue?: L2PerpsVenueId }, unknown, Response> = {
      method: "GET",
      path: PERPS_BOOK_STREAM_PATH,
      access: "public",
      limit: { perClient: { perMinute: 60, burst: 20 } },
      query: BookQuerySchema,
      cache: "no-store",
      deadlineMs: 5_000,
      async handler(ctx) {
        return bookStream.stream(ctx, { symbol: ctx.query.symbol, venue: ctx.query.venue });
      },
    };
    routes.push(bookStreamRoute);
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
