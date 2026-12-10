/**
 * The order routes (design 2.6). Every answer goes through the contract encoder, so only what
 * the schema reads is sent (no message internals, no provider payloads). Build and submit share
 * a global concurrency of 4 each: they hold an RPC simulation and a provider call.
 */
import { encode } from "@upb/core/contract/codec";
import {
  type BuildRequest,
  BuildTicketSchema,
  OrderViewSchema,
  type SubmitRequest,
} from "@upb/core/contract/order";
import type { WireSchema } from "@upb/core/contract/primitives";
import type { UnixMs } from "@upb/core/model/amount";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import { errorOf } from "../../http/respond";
import type { Route } from "../../http/types";
import {
  BUILD_BODY,
  BUILD_MAX_BYTES,
  orderIdOf,
  SUBMIT_BODY,
  SUBMIT_MAX_BYTES,
  signedBytesOf,
} from "./request";

export const BUILD_PATH = "/api/v1/orders";
export const SUBMIT_PATH = "/api/v1/orders/:id/submit";
export const VIEW_PATH = "/api/v1/orders/:id";

/** Build and submit: 10 per client per minute, at most 4 at once overall, 8 s each. */
export const ORDER_WRITE_LIMIT = {
  perClient: { perMinute: 10, burst: 5 },
  global: { concurrency: 4 },
} as const;
export const ORDER_WRITE_DEADLINE_MS = 8_000;

export function encoded<T>(schema: WireSchema<T>, value: T): Response {
  return new Response(encode(schema, value), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export type BuildFn = (
  body: BuildRequest,
  signal: AbortSignal,
  now: UnixMs,
) => Promise<BuildTicket>;

export function buildRoute(build: BuildFn): Route<unknown, BuildRequest, Response> {
  return {
    method: "POST",
    path: BUILD_PATH,
    access: "public",
    limit: ORDER_WRITE_LIMIT,
    body: { schema: BUILD_BODY, maxBytes: BUILD_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ORDER_WRITE_DEADLINE_MS,
    handler: async (ctx) => encoded(BuildTicketSchema, await build(ctx.body, ctx.signal, ctx.now)),
  };
}

export type SubmitFn = (orderId: string, signed: Uint8Array, now: UnixMs) => Promise<OrderView>;

/** An unknown or malformed id is 404, like a missing order. */
export function submitRoute(submit: SubmitFn): Route<unknown, SubmitRequest, Response> {
  return {
    method: "POST",
    path: SUBMIT_PATH,
    access: "public",
    limit: ORDER_WRITE_LIMIT,
    body: { schema: SUBMIT_BODY, maxBytes: SUBMIT_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ORDER_WRITE_DEADLINE_MS,
    async handler(ctx) {
      const id = orderIdOf(ctx.params["id"]);
      if (id === null) return errorOf("not_found");
      const view = await submit(id, signedBytesOf(ctx.body), ctx.now);
      return encoded(OrderViewSchema, view);
    },
  };
}

export type ViewFn = (orderId: string, now: UnixMs) => OrderView | null;

/** GET: read-only (never writes, never calls the chain); unknown or malformed ids are 404. */
export function viewRoute(read: ViewFn): Route<unknown, unknown, Response> {
  return {
    method: "GET",
    path: VIEW_PATH,
    access: "public",
    limit: { perClient: { perMinute: 120, burst: 30 } },
    cache: "no-store",
    deadlineMs: 1_000,
    async handler(ctx) {
      const id = orderIdOf(ctx.params["id"]);
      const view = id === null ? null : read(id, ctx.now);
      if (view === null) return errorOf("not_found");
      return encoded(OrderViewSchema, view);
    },
  };
}
