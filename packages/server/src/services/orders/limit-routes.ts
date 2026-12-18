/**
 * HTTP routes for non-custodial Spot Limit Orders via Jupiter Trigger API (`access: "public"`):
 * - GET  /api/v1/orders/limit?wallet=...
 * - POST /api/v1/orders/limit/build
 * - POST /api/v1/orders/limit/cancel
 * - POST /api/v1/orders/limit/submit
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import {
  buildSpotLimitCancel,
  buildSpotLimitOrder,
  fetchSpotLimitOrders,
  type LimitOrderDeps,
  type SpotLimitBuildRequest,
  type SpotLimitCancelRequest,
  submitSpotLimitOrder,
} from "./limit-orders";
import { createLimitTicketStore } from "./limit-verify";

export const SPOT_LIMIT_LIST_PATH = "/api/v1/orders/limit";
export const SPOT_LIMIT_BUILD_PATH = "/api/v1/orders/limit/build";
export const SPOT_LIMIT_CANCEL_PATH = "/api/v1/orders/limit/cancel";
export const SPOT_LIMIT_SUBMIT_PATH = "/api/v1/orders/limit/submit";

const UINT_STR_RE = /^[1-9]\d{0,30}$/;
const TICKET_ID_RE = /^sl_[A-Za-z0-9_-]{8,40}$/;

function isValidPubkey(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (s.length < 32 || s.length > 44) return false;
  const b = base58Decode(s);
  return b !== null && b.length === 32;
}

function isValidWallet(raw: unknown): raw is string {
  if (!isValidPubkey(raw)) return false;
  const b = base58Decode(raw.trim());
  return b !== null && isOnCurve(b);
}

const BuildLimitSchema: Schema<SpotLimitBuildRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };
    if (!isValidWallet(obj["wallet"])) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    if (!isValidPubkey(obj["inputMint"]) || !isValidPubkey(obj["outputMint"])) {
      return { ok: false, issues: ["inputMint and outputMint must be valid Solana addresses"] };
    }
    if (obj["inputMint"].trim() === obj["outputMint"].trim()) {
      return { ok: false, issues: ["inputMint and outputMint must differ"] };
    }
    const making = typeof obj["makingAmount"] === "string" ? obj["makingAmount"].trim() : "";
    const taking = typeof obj["takingAmount"] === "string" ? obj["takingAmount"].trim() : "";
    if (!UINT_STR_RE.test(making) || !UINT_STR_RE.test(taking)) {
      return {
        ok: false,
        issues: ["makingAmount and takingAmount must be positive integer strings"],
      };
    }
    const exp = obj["expiredAt"];
    if (exp !== undefined && (typeof exp !== "number" || !Number.isInteger(exp) || exp <= 0)) {
      return { ok: false, issues: ["expiredAt must be a positive Unix timestamp in seconds"] };
    }
    return {
      ok: true,
      value: {
        wallet: obj["wallet"].trim(),
        inputMint: obj["inputMint"].trim(),
        outputMint: obj["outputMint"].trim(),
        makingAmount: making,
        takingAmount: taking,
        ...(exp !== undefined ? { expiredAt: exp } : {}),
      },
    };
  },
};

const CancelLimitSchema: Schema<SpotLimitCancelRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };
    if (!isValidWallet(obj["wallet"])) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    if (!isValidPubkey(obj["orderKey"])) {
      return { ok: false, issues: ["orderKey must be a valid Solana order address"] };
    }
    return { ok: true, value: { wallet: obj["wallet"].trim(), orderKey: obj["orderKey"].trim() } };
  },
};

interface SubmitLimitBody {
  readonly ticketId: string;
  readonly signedTransaction: string;
}

const SubmitLimitSchema: Schema<SubmitLimitBody> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };
    const ticketId = typeof obj["ticketId"] === "string" ? obj["ticketId"].trim() : "";
    const signedTransaction =
      typeof obj["signedTransaction"] === "string" ? obj["signedTransaction"].trim() : "";
    if (!TICKET_ID_RE.test(ticketId) || signedTransaction.length === 0) {
      return { ok: false, issues: ["ticketId and signedTransaction are required"] };
    }
    return { ok: true, value: { ticketId, signedTransaction } };
  },
};

export interface SpotLimitRoutesOptions extends LimitOrderDeps {
  readonly isOrdersPaused?: () => boolean;
}

export function createSpotLimitRoutes(deps: SpotLimitRoutesOptions): readonly AnyRoute[] {
  const store = createLimitTicketStore(deps.clock);
  const checkNotPaused = () => {
    if (deps.isOrdersPaused?.() === true) {
      throw new ApiError("unavailable", "Order execution is paused by operator controls", {
        reason: "orders_paused",
      });
    }
  };

  const listRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: SPOT_LIMIT_LIST_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const wallet = new URL(ctx.req.url).searchParams.get("wallet")?.trim() ?? "";
      if (!isValidWallet(wallet)) {
        throw new ApiError("bad_request", "wallet query parameter must be a valid Solana address");
      }
      const orders = await fetchSpotLimitOrders(deps, wallet, ctx.signal);
      return json({ wallet, orders }, 200, "no-store");
    },
  };

  const buildRoute: Route<unknown, SpotLimitBuildRequest, Response> = {
    method: "POST",
    path: SPOT_LIMIT_BUILD_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: BuildLimitSchema, maxBytes: 2_048 },
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      checkNotPaused();
      return json(await buildSpotLimitOrder(deps, store, ctx.body, ctx.signal), 200, "no-store");
    },
  };

  const cancelRoute: Route<unknown, SpotLimitCancelRequest, Response> = {
    method: "POST",
    path: SPOT_LIMIT_CANCEL_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: CancelLimitSchema, maxBytes: 1_024 },
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      checkNotPaused();
      return json(await buildSpotLimitCancel(deps, store, ctx.body, ctx.signal), 200, "no-store");
    },
  };

  const submitRoute: Route<unknown, SubmitLimitBody, Response> = {
    method: "POST",
    path: SPOT_LIMIT_SUBMIT_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: SubmitLimitSchema, maxBytes: 8_192 },
    cache: "no-store",
    deadlineMs: 12_000,
    async handler(ctx) {
      checkNotPaused();
      const res = await submitSpotLimitOrder(
        deps,
        store,
        ctx.body.ticketId,
        ctx.body.signedTransaction,
        ctx.signal,
      );
      return json(res, 200, "no-store");
    },
  };

  return [listRoute, buildRoute, cancelRoute, submitRoute];
}
