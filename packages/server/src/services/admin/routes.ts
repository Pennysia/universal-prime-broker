/**
 * Protected Admin Console HTTP routes (/internal/admin/*).
 * Every route declares access: "internal" (enforced by router via SHA-256 + timingSafeEqual
 * against INTERNAL_TOKEN; 503 if unset, 401 if missing/wrong) and cache: "no-store".
 */
import {
  type AdminOrdersPauseRequest,
  AdminOrdersPauseRequestSchema,
  type AdminPatch,
  AdminPatchSchema,
  AdminSnapshotSchema,
  type AdminToggleSourceRequest,
  AdminToggleSourceRequestSchema,
  DEFAULT_PERPS_ALLOWED_VENUES,
} from "@upb/core/contract/admin";
import { asSchema, encode } from "@upb/core/contract/codec";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import type { AnyRoute, Route, RouteLimit } from "../../http/types";
import { type AdminSnapshotDeps, buildAdminSnapshot } from "./snapshot";

export const ADMIN_STATE_PATH = "/internal/admin/state";
export const ADMIN_CONFIG_PATH = "/internal/admin/config";
export const ADMIN_TOGGLE_PATH = "/internal/admin/providers/toggle";
export const ADMIN_PAUSE_PATH = "/internal/admin/orders/pause";
export const ADMIN_RESET_PATH = "/internal/admin/reset";

export const ADMIN_CONFIG_MAX_BYTES = 16_384;
const ADMIN_SMALL_MAX_BYTES = 4_096;
const ADMIN_DEADLINE_MS = 2_000;

const ADMIN_READ_LIMIT: RouteLimit = { perClient: { perMinute: 60, burst: 20 } };
const ADMIN_WRITE_LIMIT: RouteLimit = { perClient: { perMinute: 30, burst: 10 } };

const KNOWN_SPOT_IDS: ReadonlySet<string> = new Set(PROVIDER_ORDER);
const KNOWN_PERPS_IDS: ReadonlySet<string> = new Set(DEFAULT_PERPS_ALLOWED_VENUES);

function snapshotResponse(deps: AdminSnapshotDeps, now: UnixMs): Response {
  const snapshot = buildAdminSnapshot(deps, now);
  return new Response(encode(AdminSnapshotSchema, snapshot), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function createAdminRoutes(deps: AdminSnapshotDeps): readonly AnyRoute[] {
  const stateRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: ADMIN_STATE_PATH,
    access: "internal",
    limit: ADMIN_READ_LIMIT,
    cache: "no-store",
    deadlineMs: ADMIN_DEADLINE_MS,
    handler: async (ctx) => snapshotResponse(deps, ctx.now),
  };

  const configRoute: Route<unknown, AdminPatch, Response> = {
    method: "POST",
    path: ADMIN_CONFIG_PATH,
    access: "internal",
    limit: ADMIN_WRITE_LIMIT,
    body: { schema: asSchema(AdminPatchSchema), maxBytes: ADMIN_CONFIG_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ADMIN_DEADLINE_MS,
    handler: async (ctx) => {
      deps.runtimeConfig.patch(ctx.body, ctx.client, ctx.now);
      return snapshotResponse(deps, ctx.now);
    },
  };

  const toggleRoute: Route<unknown, AdminToggleSourceRequest, Response> = {
    method: "POST",
    path: ADMIN_TOGGLE_PATH,
    access: "internal",
    limit: ADMIN_WRITE_LIMIT,
    body: { schema: asSchema(AdminToggleSourceRequestSchema), maxBytes: ADMIN_SMALL_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ADMIN_DEADLINE_MS,
    handler: async (ctx) => {
      const { id, kind, paused } = ctx.body;
      const valid = kind === "spot" ? KNOWN_SPOT_IDS.has(id) : KNOWN_PERPS_IDS.has(id);
      if (!valid) {
        throw new ApiError("bad_request", `Unknown ${kind} provider identifier`, {
          reason: "unknown_source",
        });
      }
      deps.runtimeConfig.toggleSource(id, paused, kind, ctx.client, ctx.now);
      return snapshotResponse(deps, ctx.now);
    },
  };

  const pauseRoute: Route<unknown, AdminOrdersPauseRequest, Response> = {
    method: "POST",
    path: ADMIN_PAUSE_PATH,
    access: "internal",
    limit: ADMIN_WRITE_LIMIT,
    body: { schema: asSchema(AdminOrdersPauseRequestSchema), maxBytes: ADMIN_SMALL_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ADMIN_DEADLINE_MS,
    handler: async (ctx) => {
      deps.runtimeConfig.setOrdersPaused(ctx.body.paused, ctx.client, ctx.now);
      return snapshotResponse(deps, ctx.now);
    },
  };

  const resetRoute: Route<unknown, unknown, Response> = {
    method: "POST",
    path: ADMIN_RESET_PATH,
    access: "internal",
    limit: ADMIN_WRITE_LIMIT,
    cache: "no-store",
    deadlineMs: ADMIN_DEADLINE_MS,
    handler: async (ctx) => {
      deps.runtimeConfig.reset(ctx.client, ctx.now);
      return snapshotResponse(deps, ctx.now);
    },
  };

  return [stateRoute, configRoute, toggleRoute, pauseRoute, resetRoute];
}
