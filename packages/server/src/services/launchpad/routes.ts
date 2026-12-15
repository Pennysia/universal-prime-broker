/**
 * New-token scanner HTTP routes (`access: "public"`):
 * - GET /api/v1/new-tokens         (?filter=all|passed&limit=50)
 * - GET /api/v1/new-tokens/stream  (SSE backed by CoinGecko WS G4 / polling fallback)
 * - GET /api/v1/new-tokens/:mint   (?probe=1 for live $100 USDC executable quote check)
 */
import { isAddress, mint as toMint } from "@upb/core/model/amount";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { NewTokenFeed } from "./feed";
import {
  type ExecutableQuoteProbe,
  PROBE_AMOUNT_IN_RAW,
  PROBE_NOTIONAL_USD,
  PROBE_USDC_MINT,
  type QuoteProbeFn,
} from "./quote-probe";
import type { LaunchpadStreamHandler } from "./stream";

export const NEW_TOKENS_PATH = "/api/v1/new-tokens";
export const NEW_TOKEN_ITEM_PATH = "/api/v1/new-tokens/:mint";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface LaunchpadRouteDeps {
  readonly feed: NewTokenFeed;
  readonly probeQuote?: QuoteProbeFn;
  readonly stream?: LaunchpadStreamHandler;
}

interface ListQuery {
  readonly filter: "all" | "passed";
  readonly limit: number;
}

interface ItemQuery {
  readonly probe: boolean;
}

const ItemQuerySchema: Schema<ItemQuery> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    for (const k of Object.keys(obj)) {
      if (k !== "probe") return { ok: false, issues: [`unknown query parameter: ${k}`] };
    }
    const raw = obj["probe"];
    if (raw === undefined || raw === "" || raw === "0" || raw === "false") {
      return { ok: true, value: { probe: false } };
    }
    if (raw === "1" || raw === "true") {
      return { ok: true, value: { probe: true } };
    }
    return { ok: false, issues: ["probe must be true or false"] };
  },
};

const ListQuerySchema: Schema<ListQuery> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const rawFilter = obj["filter"];
    let filter: "all" | "passed" = "all";
    if (rawFilter !== undefined) {
      if (rawFilter !== "all" && rawFilter !== "passed") {
        return { ok: false, issues: ["filter must be 'all' or 'passed'"] };
      }
      filter = rawFilter;
    }

    const rawLimit = obj["limit"];
    let limit = DEFAULT_LIMIT;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^\d{1,3}$/.test(rawLimit)) {
        return { ok: false, issues: ["limit must be an integer between 1 and 100"] };
      }
      const parsed = Number.parseInt(rawLimit, 10);
      if (parsed < 1 || parsed > MAX_LIMIT) {
        return { ok: false, issues: ["limit must be between 1 and 100"] };
      }
      limit = parsed;
    }
    return { ok: true, value: { filter, limit } };
  },
};

export function createLaunchpadRoutes(deps: LaunchpadRouteDeps): AnyRoute[] {
  const listRoute: Route<ListQuery, unknown, Response> = {
    method: "GET",
    path: NEW_TOKENS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: ListQuerySchema,
    cache: { maxAgeS: 15, swrS: 60 },
    deadlineMs: 5_000,
    async handler(ctx) {
      const res = await deps.feed.list(ctx.signal);
      if (!res.ok) {
        return errorOf(res.reason === "rate_limited" ? "rate_limited" : "upstream_unavailable");
      }
      const filtered =
        ctx.query.filter === "passed" ? res.value.filter((token) => token.gates.passed) : res.value;
      const tokens = filtered.slice(0, ctx.query.limit);
      return json(
        {
          tokens,
          total: filtered.length,
          filter: ctx.query.filter,
          observedAt: res.observedAt,
          source: res.source,
        },
        200,
        { maxAgeS: 15, swrS: 60 },
      );
    },
  };

  const itemRoute: Route<ItemQuery, unknown, Response> = {
    method: "GET",
    path: NEW_TOKEN_ITEM_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: ItemQuerySchema,
    cache: { maxAgeS: 15, swrS: 60 },
    deadlineMs: 6_000,
    async handler(ctx) {
      const rawMint = ctx.params["mint"] ?? "";
      if (!isAddress(rawMint)) {
        return errorOf("bad_request", { reason: "invalid_mint" });
      }
      const targetMint = toMint(rawMint);
      const runProbe = async (): Promise<ExecutableQuoteProbe> => {
        if (deps.probeQuote !== undefined) return deps.probeQuote(targetMint, ctx.signal);
        return {
          executable: false,
          sizeUsd: PROBE_NOTIONAL_USD,
          quoteMint: PROBE_USDC_MINT,
          amountInRaw: PROBE_AMOUNT_IN_RAW.toString(),
          outRaw: null,
          winningVenue: null,
          routeHops: null,
          impactBps: null,
          providersTried: 0,
          providersQuoted: 0,
          reason: "quote_probe_unwired",
          observedAt: ctx.now,
        };
      };

      const [res, executableQuote] = await Promise.all([
        deps.feed.getByMint(targetMint, ctx.signal),
        ctx.query.probe ? runProbe() : Promise.resolve(undefined),
      ]);

      const streamToken = deps.stream?.findByMint(targetMint) ?? null;
      if (!res.ok) {
        if (ctx.query.probe && executableQuote !== undefined) {
          return json(
            {
              token: streamToken,
              executableQuote,
              observedAt: executableQuote.observedAt,
              source: streamToken?.source ?? { id: "providers", endpoint: "launchpad quote probe" },
            },
            200,
            "no-store",
          );
        }
        return errorOf(res.reason === "rate_limited" ? "rate_limited" : "upstream_unavailable");
      }

      const token = res.value ?? streamToken;
      if (token === null) {
        if (ctx.query.probe && executableQuote !== undefined) {
          return json(
            {
              token: null,
              executableQuote,
              observedAt: executableQuote.observedAt,
              source: { id: "providers", endpoint: "launchpad quote probe" },
            },
            200,
            "no-store",
          );
        }
        return errorOf("not_found");
      }

      return json(
        {
          token,
          ...(executableQuote !== undefined ? { executableQuote } : {}),
          observedAt: res.observedAt,
          source: res.source,
        },
        200,
        ctx.query.probe ? "no-store" : { maxAgeS: 15, swrS: 60 },
      );
    },
  };

  return deps.stream !== undefined
    ? [listRoute, deps.stream.route, itemRoute]
    : [listRoute, itemRoute];
}
