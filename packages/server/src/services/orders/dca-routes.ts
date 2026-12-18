/**
 * HTTP routes for non-custodial Recurring DCA orders via Jupiter Recurring API (`access: "public"`):
 * - GET  /api/v1/orders/dca?wallet=...
 * - POST /api/v1/orders/dca/build
 * - POST /api/v1/orders/dca/cancel
 * - POST /api/v1/orders/dca/submit
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import {
  buildSpotDcaCancel,
  buildSpotDcaOrder,
  type DcaOrderDeps,
  fetchSpotDcaOrders,
  type SpotDcaBuildRequest,
  type SpotDcaCancelRequest,
  submitSpotDcaOrder,
} from "./dca-orders";
import { createLimitTicketStore } from "./limit-verify";

export const SPOT_DCA_LIST_PATH = "/api/v1/orders/dca";
export const SPOT_DCA_BUILD_PATH = "/api/v1/orders/dca/build";
export const SPOT_DCA_CANCEL_PATH = "/api/v1/orders/dca/cancel";
export const SPOT_DCA_SUBMIT_PATH = "/api/v1/orders/dca/submit";

const UINT_STR_RE = /^[1-9]\d{0,15}$/;
const TICKET_ID_RE = /^sd_[A-Za-z0-9_-]{8,40}$/;
const MIN_INTERVAL_SEC = 60;
const MAX_INTERVAL_SEC = 365 * 86_400;
const MIN_CYCLES = 2;
const MAX_CYCLES = 365;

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

function optPosNum(v: unknown): number | null | "invalid" {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return "invalid";
  return v;
}

const BuildDcaSchema: Schema<SpotDcaBuildRequest> = {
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
    const inAmount = typeof obj["inAmount"] === "string" ? obj["inAmount"].trim() : "";
    if (!UINT_STR_RE.test(inAmount)) {
      return { ok: false, issues: ["inAmount must be a positive canonical integer string"] };
    }
    const cycles = obj["numberOfOrders"];
    if (
      typeof cycles !== "number" ||
      !Number.isInteger(cycles) ||
      cycles < MIN_CYCLES ||
      cycles > MAX_CYCLES
    ) {
      return {
        ok: false,
        issues: [`numberOfOrders must be an integer between ${MIN_CYCLES} and ${MAX_CYCLES}`],
      };
    }
    const interval = obj["intervalSeconds"];
    if (
      typeof interval !== "number" ||
      !Number.isInteger(interval) ||
      interval < MIN_INTERVAL_SEC ||
      interval > MAX_INTERVAL_SEC
    ) {
      return {
        ok: false,
        issues: [
          `intervalSeconds must be an integer between ${MIN_INTERVAL_SEC} and ${MAX_INTERVAL_SEC}`,
        ],
      };
    }
    const minPrice = optPosNum(obj["minPrice"]);
    const maxPrice = optPosNum(obj["maxPrice"]);
    if (minPrice === "invalid" || maxPrice === "invalid") {
      return {
        ok: false,
        issues: ["minPrice and maxPrice must be positive numbers when provided"],
      };
    }
    if (minPrice !== null && maxPrice !== null && minPrice >= maxPrice) {
      return { ok: false, issues: ["minPrice must be strictly less than maxPrice"] };
    }
    const startAt = obj["startAt"];
    if (
      startAt !== undefined &&
      startAt !== null &&
      (typeof startAt !== "number" || !Number.isInteger(startAt) || startAt <= 0)
    ) {
      return { ok: false, issues: ["startAt must be a positive Unix timestamp in seconds"] };
    }
    return {
      ok: true,
      value: {
        wallet: obj["wallet"].trim(),
        inputMint: obj["inputMint"].trim(),
        outputMint: obj["outputMint"].trim(),
        inAmount,
        numberOfOrders: cycles,
        intervalSeconds: interval,
        ...(minPrice !== null ? { minPrice } : {}),
        ...(maxPrice !== null ? { maxPrice } : {}),
        ...(typeof startAt === "number" ? { startAt } : {}),
      },
    };
  },
};

const CancelDcaSchema: Schema<SpotDcaCancelRequest> = {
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

const SubmitDcaSchema: Schema<{ readonly ticketId: string; readonly signedTransaction: string }> = {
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

export interface SpotDcaRoutesOptions extends DcaOrderDeps {
  readonly isOrdersPaused?: () => boolean;
}

export function createSpotDcaRoutes(deps: SpotDcaRoutesOptions): readonly AnyRoute[] {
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
    path: SPOT_DCA_LIST_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const wallet = new URL(ctx.req.url).searchParams.get("wallet")?.trim() ?? "";
      if (!isValidWallet(wallet)) {
        throw new ApiError("bad_request", "wallet query parameter must be a valid Solana address");
      }
      const orders = await fetchSpotDcaOrders(deps, wallet, ctx.signal);
      return json({ wallet, orders }, 200, "no-store");
    },
  };

  const buildRoute: Route<unknown, SpotDcaBuildRequest, Response> = {
    method: "POST",
    path: SPOT_DCA_BUILD_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: BuildDcaSchema, maxBytes: 2_048 },
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      checkNotPaused();
      return json(await buildSpotDcaOrder(deps, store, ctx.body, ctx.signal), 200, "no-store");
    },
  };

  const cancelRoute: Route<unknown, SpotDcaCancelRequest, Response> = {
    method: "POST",
    path: SPOT_DCA_CANCEL_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: CancelDcaSchema, maxBytes: 1_024 },
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      return json(await buildSpotDcaCancel(deps, store, ctx.body, ctx.signal), 200, "no-store");
    },
  };

  const submitRoute: Route<
    unknown,
    { readonly ticketId: string; readonly signedTransaction: string },
    Response
  > = {
    method: "POST",
    path: SPOT_DCA_SUBMIT_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 }, global: { concurrency: 6 } },
    body: { schema: SubmitDcaSchema, maxBytes: 16_384 },
    cache: "no-store",
    deadlineMs: 12_000,
    async handler(ctx) {
      checkNotPaused();
      return json(
        await submitSpotDcaOrder(
          deps,
          store,
          ctx.body.ticketId,
          ctx.body.signedTransaction,
          ctx.signal,
        ),
        200,
        "no-store",
      );
    },
  };

  return [listRoute, buildRoute, cancelRoute, submitRoute];
}
