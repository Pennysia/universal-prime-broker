/**
 * New-token scanner HTTP routes (`access: "public"`):
 * - GET /api/v1/new-tokens       (?filter=all|passed&limit=50)
 * - GET /api/v1/new-tokens/:mint
 */
import { isAddress, mint as toMint } from "@upb/core/model/amount";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { NewTokenFeed } from "./feed";

export const NEW_TOKENS_PATH = "/api/v1/new-tokens";
export const NEW_TOKEN_ITEM_PATH = "/api/v1/new-tokens/:mint";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface LaunchpadRouteDeps {
  readonly feed: NewTokenFeed;
}

interface ListQuery {
  readonly filter: "all" | "passed";
  readonly limit: number;
}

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

  const itemRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: NEW_TOKEN_ITEM_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 15, swrS: 60 },
    deadlineMs: 5_000,
    async handler(ctx) {
      const rawMint = ctx.params["mint"] ?? "";
      if (!isAddress(rawMint)) {
        return errorOf("bad_request", { reason: "invalid_mint" });
      }
      const res = await deps.feed.getByMint(toMint(rawMint), ctx.signal);
      if (!res.ok) {
        return errorOf(res.reason === "rate_limited" ? "rate_limited" : "upstream_unavailable");
      }
      if (res.value === null) return errorOf("not_found");
      return json({ token: res.value, observedAt: res.observedAt, source: res.source }, 200, {
        maxAgeS: 15,
        swrS: 60,
      });
    },
  };

  return [listRoute, itemRoute];
}
