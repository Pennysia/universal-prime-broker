/**
 * The order routes (design 2.6). Every answer goes through the contract encoder, so only what
 * the schema reads is sent (no message internals, no provider payloads). Build and submit share
 * a global concurrency of 4 each: they hold an RPC simulation and a provider call.
 */
import { encode } from "@upb/core/contract/codec";
import {
  type BuildRequest,
  BuildTicketSchema,
  type BundleSubmitRequest,
  type BundleSubmitResponse,
  BundleSubmitResponseSchema,
  OrderViewSchema,
  type SubmitRequest,
} from "@upb/core/contract/order";
import type { WireSchema } from "@upb/core/contract/primitives";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import type { OrderStore } from "../../apis";
import { errorOf } from "../../http/respond";
import type { Route } from "../../http/types";
import {
  BUILD_BODY,
  BUILD_MAX_BYTES,
  BUNDLE_SUBMIT_BODY,
  BUNDLE_SUBMIT_MAX_BYTES,
  orderIdOf,
  SUBMIT_BODY,
  SUBMIT_MAX_BYTES,
  signedBytesOf,
} from "./request";

export const BUILD_PATH = "/api/v1/orders";
export const SUBMIT_PATH = "/api/v1/orders/:id/submit";
export const BUNDLE_SUBMIT_PATH = "/api/v1/orders/bundle/submit";
export const VIEW_PATH = "/api/v1/orders/:id";

/** Build and submit: 10 per client per minute, at most 4 at once overall, 8 s each. */
export const ORDER_WRITE_LIMIT = {
  perClient: { perMinute: 10, burst: 5 },
  global: { concurrency: 4 },
} as const;
export const ORDER_WRITE_DEADLINE_MS = 8_000;
/** Default maximum concurrent in-flight orders per wallet. */
export const MAX_IN_FLIGHT_PER_WALLET = 3;

export interface WalletLimitOptions {
  /** When provided, counts in-flight orders in the store for the taker wallet. */
  store?: Pick<OrderStore, "inFlight" | "get">;
  /** Maximum concurrent in-flight orders per wallet (default MAX_IN_FLIGHT_PER_WALLET). */
  maxInFlightPerWallet?: number;
  /** Live kill-switch check; refuses new builds and built-order submissions when true. */
  isOrdersPaused?: () => boolean;
}

function ordersPausedError(): ApiError {
  return new ApiError("unavailable", "Order execution is paused by operator controls", {
    reason: "orders_paused",
  });
}

function walletBusy(limit: number): ApiError {
  return new ApiError("rate_limited", "Too many orders in flight for this wallet", {
    scope: "wallet",
    limit,
  });
}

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

export function buildRoute(
  build: BuildFn,
  options?: WalletLimitOptions,
): Route<unknown, BuildRequest, Response> {
  const limit = Math.max(1, options?.maxInFlightPerWallet ?? MAX_IN_FLIGHT_PER_WALLET);
  const activeBuilds = new Map<string, number>();
  return {
    method: "POST",
    path: BUILD_PATH,
    access: "public",
    limit: ORDER_WRITE_LIMIT,
    body: { schema: BUILD_BODY, maxBytes: BUILD_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ORDER_WRITE_DEADLINE_MS,
    async handler(ctx) {
      if (options?.isOrdersPaused?.() === true) throw ordersPausedError();
      const wallet = ctx.body.taker;
      const inFlight = options?.store?.inFlight().filter((o) => o.taker === wallet).length ?? 0;
      const active = activeBuilds.get(wallet) ?? 0;
      if (inFlight + active >= limit) throw walletBusy(limit);
      activeBuilds.set(wallet, active + 1);
      try {
        return encoded(BuildTicketSchema, await build(ctx.body, ctx.signal, ctx.now));
      } finally {
        const left = (activeBuilds.get(wallet) ?? 1) - 1;
        if (left <= 0) activeBuilds.delete(wallet);
        else activeBuilds.set(wallet, left);
      }
    },
  };
}

export type SubmitFn = (
  orderId: string,
  signed: Uint8Array,
  now: UnixMs,
  signal: AbortSignal,
) => Promise<OrderView>;

/** An unknown or malformed id is 404, like a missing order. */
export function submitRoute(
  submit: SubmitFn,
  options?: WalletLimitOptions,
): Route<unknown, SubmitRequest, Response> {
  const limit = Math.max(1, options?.maxInFlightPerWallet ?? MAX_IN_FLIGHT_PER_WALLET);
  const activeSubmits = new Map<string, Map<string, number>>();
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
      const order = options?.store?.get(id) ?? null;
      let gatedWallet: string | null = null;
      // Only gate new submissions (state === "built"); idempotent repeats always pass.
      if (order !== null && order.state === "built") {
        if (options?.isOrdersPaused?.() === true) throw ordersPausedError();
        const wallet = order.taker;
        const ids = new Set(
          options?.store
            ?.inFlight()
            .filter((o) => o.taker === wallet)
            .map((o) => o.id) ?? [],
        );
        const pending = activeSubmits.get(wallet);
        if (pending !== undefined) for (const pendingId of pending.keys()) ids.add(pendingId);
        if (!ids.has(id) && ids.size >= limit) throw walletBusy(limit);
        const next = pending ?? new Map<string, number>();
        next.set(id, (next.get(id) ?? 0) + 1);
        activeSubmits.set(wallet, next);
        gatedWallet = wallet;
      }
      try {
        const view = await submit(id, signedBytesOf(ctx.body), ctx.now, ctx.signal);
        return encoded(OrderViewSchema, view);
      } finally {
        if (gatedWallet !== null) {
          const pending = activeSubmits.get(gatedWallet);
          if (pending !== undefined) {
            const left = (pending.get(id) ?? 1) - 1;
            if (left <= 0) pending.delete(id);
            else pending.set(id, left);
            if (pending.size === 0) activeSubmits.delete(gatedWallet);
          }
        }
      }
    },
  };
}

export type BundleSubmitFn = (
  items: readonly { readonly orderId: string; readonly signed: Uint8Array }[],
  now: UnixMs,
  signal: AbortSignal,
) => Promise<BundleSubmitResponse>;

/** POST /api/v1/orders/bundle/submit: atomic 2–5 leg bundle submission. */
export function bundleSubmitRoute(
  submit: BundleSubmitFn,
  options?: WalletLimitOptions,
): Route<unknown, BundleSubmitRequest, Response> {
  return {
    method: "POST",
    path: BUNDLE_SUBMIT_PATH,
    access: "public",
    limit: ORDER_WRITE_LIMIT,
    body: { schema: BUNDLE_SUBMIT_BODY, maxBytes: BUNDLE_SUBMIT_MAX_BYTES },
    cache: "no-store",
    deadlineMs: ORDER_WRITE_DEADLINE_MS,
    async handler(ctx) {
      if (options?.isOrdersPaused?.() === true) throw ordersPausedError();
      const items = ctx.body.orders.map((row) => ({
        orderId: row.orderId,
        signed: signedBytesOf({ signedTransaction: row.signedTransaction }),
      }));
      const res = await submit(items, ctx.now, ctx.signal);
      return encoded(BundleSubmitResponseSchema, res);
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
