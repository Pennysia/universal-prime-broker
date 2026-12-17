/**
 * HTTP routes for non-custodial Perps execution (`access: "public"`):
 * - POST /api/v1/perps/orders/build
 * - POST /api/v1/perps/orders/:id/submit
 * - GET  /api/v1/perps/orders/:id
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger, Secret } from "@upb/core/model/runtime";
import type { Sender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { RandomFn } from "../../module";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import { buildPerpsOrder } from "./order-build";
import { createPerpsOrderStore } from "./order-store";
import { submitPerpsOrder } from "./order-submit";
import type {
  PerpsOrderAction,
  PerpsOrderBuildRequest,
  PerpsOrderSubmitRequest,
} from "./order-types";
import { type PerpsVenueId, SOLANA_NATIVE_PERPS_VENUES } from "./types";
import type { PerpsVenueRegistry } from "./venues";

export const PERPS_ORDERS_BUILD_PATH = "/api/v1/perps/orders/build";
export const PERPS_ORDERS_SUBMIT_PATH = "/api/v1/perps/orders/:id/submit";
export const PERPS_ORDERS_STATUS_PATH = "/api/v1/perps/orders/:id";

const VALID_VENUES = new Set<PerpsVenueId>(SOLANA_NATIVE_PERPS_VENUES);
const VALID_ACTIONS = new Set<PerpsOrderAction>(["open", "close", "deposit", "withdraw"]);
const SYMBOL_RE = /^[A-Za-z0-9]{1,16}$/;
const ORDER_ID_RE = /^po_[A-Za-z0-9_-]{8,40}$/;

const BuildBodySchema: Schema<PerpsOrderBuildRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };
    const venue = obj["venue"];
    if (typeof venue !== "string" || !VALID_VENUES.has(venue as PerpsVenueId)) {
      return {
        ok: false,
        issues: ["venue must be pacifica, phoenix, jupiter_perps, gmtrade, or bulk"],
      };
    }
    const action = obj["action"];
    if (typeof action !== "string" || !VALID_ACTIONS.has(action as PerpsOrderAction)) {
      return { ok: false, issues: ["action must be open, close, deposit, or withdraw"] };
    }
    const rawSym = typeof obj["symbol"] === "string" ? obj["symbol"].trim() : "";
    if (!SYMBOL_RE.test(rawSym)) {
      return { ok: false, issues: ["symbol must be 1-16 alphanumeric characters"] };
    }
    const wallet = typeof obj["wallet"] === "string" ? obj["wallet"].trim() : "";
    const bytes = wallet.length >= 32 && wallet.length <= 44 ? base58Decode(wallet) : null;
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    const side = obj["side"];
    if (side !== undefined && side !== "long" && side !== "short") {
      return { ok: false, issues: ["side must be 'long' or 'short'"] };
    }
    const rawCol = obj["collateralUsd"];
    const collateralUsd =
      typeof rawCol === "string"
        ? rawCol.trim()
        : typeof rawCol === "number" && Number.isFinite(rawCol)
          ? String(rawCol)
          : undefined;
    const rawLev = obj["leverage"];
    if (rawLev !== undefined && (typeof rawLev !== "number" || !Number.isFinite(rawLev))) {
      return { ok: false, issues: ["leverage must be a finite number"] };
    }
    const rawSize = obj["sizeBase"];
    const sizeBase =
      typeof rawSize === "string"
        ? rawSize.trim()
        : typeof rawSize === "number" && Number.isFinite(rawSize)
          ? String(rawSize)
          : undefined;
    const rawIso = obj["isolated"];
    if (rawIso !== undefined && typeof rawIso !== "boolean") {
      return { ok: false, issues: ["isolated must be a boolean"] };
    }
    const rawMode = obj["executionMode"];
    if (rawMode !== undefined && rawMode !== "standard" && rawMode !== "mev_protect") {
      return { ok: false, issues: ["executionMode must be 'standard' or 'mev_protect'"] };
    }

    return {
      ok: true,
      value: {
        venue: venue as PerpsVenueId,
        action: action as PerpsOrderAction,
        symbol: rawSym.toUpperCase(),
        wallet,
        ...(side !== undefined ? { side } : {}),
        ...(collateralUsd !== undefined ? { collateralUsd } : {}),
        ...(rawLev !== undefined ? { leverage: rawLev } : {}),
        ...(sizeBase !== undefined ? { sizeBase } : {}),
        ...(rawIso !== undefined ? { isolated: rawIso } : {}),
        ...(rawMode !== undefined ? { executionMode: rawMode } : {}),
      },
    };
  },
};

const SubmitBodySchema: Schema<PerpsOrderSubmitRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };

    if (
      typeof obj["signedTransaction"] === "string" &&
      obj["signedTransaction"].trim().length > 0
    ) {
      return { ok: true, value: { signedTransaction: obj["signedTransaction"].trim() } };
    }
    if (Array.isArray(obj["signatures"]) && obj["signatures"].length > 0) {
      const sigs: { id: string; signature: string }[] = [];
      for (const row of obj["signatures"]) {
        const r =
          typeof row === "object" && row !== null && !Array.isArray(row)
            ? (row as Record<string, unknown>)
            : null;
        if (
          r === null ||
          typeof r["id"] !== "string" ||
          r["id"].trim() === "" ||
          typeof r["signature"] !== "string" ||
          r["signature"].trim() === ""
        ) {
          return {
            ok: false,
            issues: ["each signature entry requires non-empty id and signature"],
          };
        }
        sigs.push({ id: r["id"].trim(), signature: r["signature"].trim() });
      }
      return { ok: true, value: { signatures: sigs } };
    }
    return { ok: false, issues: ["body requires signedTransaction or signatures array"] };
  },
};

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
    body: { schema: BuildBodySchema, maxBytes: 4_096 },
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
    body: { schema: SubmitBodySchema, maxBytes: 16_384 },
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
