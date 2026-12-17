/**
 * HTTP routes for non-custodial Perps execution (`access: "public"`):
 * - POST /api/v1/perps/orders/build
 * - POST /api/v1/perps/orders/:id/submit
 * - GET  /api/v1/perps/orders/:id
 */
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger, Secret } from "@upb/core/model/runtime";
import type { Sender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import { json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { RandomFn } from "../../module";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import { buildPerpsOrder } from "./order-build";
import { PerpsBuildBodySchema, PerpsSubmitBodySchema } from "./order-schemas";
import { createPerpsOrderStore } from "./order-store";
import { submitPerpsOrder } from "./order-submit";
import type { PerpsOrderBuildRequest, PerpsOrderSubmitRequest } from "./order-types";
import type { PerpsVenueRegistry } from "./venues";

export const PERPS_ORDERS_BUILD_PATH = "/api/v1/perps/orders/build";
export const PERPS_ORDERS_SUBMIT_PATH = "/api/v1/perps/orders/:id/submit";
export const PERPS_ORDERS_STATUS_PATH = "/api/v1/perps/orders/:id";

const ORDER_ID_RE = /^po_[A-Za-z0-9_-]{8,40}$/;

export interface PerpsOrderRoutesDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsConfigSource;
  readonly rpc: Pick<Rpc, "getLatestBlockhash" | "simulateTransaction" | "sendTransaction"> &
    Partial<Pick<Rpc, "getMultipleAccounts" | "getSignatureStatuses" | "getPriorityFeeEstimate">>;
  readonly sender?: Sender | null;
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly log: Logger;
  readonly random: RandomFn;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
  readonly bulkBaseUrl?: string;
}

export function createPerpsOrderRoutes(deps: PerpsOrderRoutesDeps): readonly AnyRoute[] {
  const store = createPerpsOrderStore(deps.clock);

  const buildRoute: Route<unknown, PerpsOrderBuildRequest, Response> = {
    method: "POST",
    path: PERPS_ORDERS_BUILD_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 10 } },
    body: { schema: PerpsBuildBodySchema, maxBytes: 4_096 },
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      const built = await buildPerpsOrder(
        { ...deps, config: resolvePerpsConfig(deps.config), store, senderOn: deps.sender != null },
        ctx.body,
        ctx.signal,
      );
      return json(built, 200, "no-store");
    },
  };

  const submitRoute: Route<unknown, PerpsOrderSubmitRequest, Response> = {
    method: "POST",
    path: PERPS_ORDERS_SUBMIT_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 10 } },
    body: { schema: PerpsSubmitBodySchema, maxBytes: 16_384 },
    cache: "no-store",
    deadlineMs: 12_000,
    async handler(ctx) {
      const id = ctx.params["id"] ?? "";
      if (!ORDER_ID_RE.test(id)) throw new ApiError("bad_request", "invalid perps order id");
      const submitted = await submitPerpsOrder(
        { ...deps, config: resolvePerpsConfig(deps.config), store },
        id,
        ctx.body,
        ctx.signal,
      );
      return json(submitted, 200, "no-store");
    },
  };

  const statusRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: PERPS_ORDERS_STATUS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 5_000,
    async handler(ctx) {
      const id = ctx.params["id"] ?? "";
      if (!ORDER_ID_RE.test(id)) throw new ApiError("bad_request", "invalid perps order id");
      const view = store.view(id);
      if (view === null) throw new ApiError("not_found", "Perps order not found");
      if (
        view.kind === "transaction" &&
        view.status === "submitted" &&
        view.signature !== null &&
        deps.rpc.getSignatureStatuses !== undefined
      ) {
        try {
          const [sigStatus] = await deps.rpc.getSignatureStatuses([view.signature]);
          if (sigStatus != null) {
            if (sigStatus.failed || sigStatus.err !== null) {
              store.complete(id, { status: "failed" });
            } else if (
              sigStatus.confirmationStatus === "confirmed" ||
              sigStatus.confirmationStatus === "finalized"
            ) {
              store.complete(id, { status: "filled" });
            }
          }
        } catch {
          // Non-fatal: return latest known ticket state if RPC status check is unavailable.
        }
      }
      return json(store.view(id) ?? view, 200, "no-store");
    },
  };

  return [buildRoute, submitRoute, statusRoute];
}
