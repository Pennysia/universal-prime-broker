/**
 * Non-custodial Spot Limit Order pipeline via Jupiter Trigger API v1
 * (`https://api.jup.ag/trigger/v1/{createOrder,cancelOrder,execute,getTriggerOrders}`).
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger, Secret } from "@upb/core/model/runtime";
import type { Address, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import {
  inspectLimitWire,
  LIMIT_TICKET_TTL_MS,
  type LimitTicketStore,
  verifyAndSerializeLimitTx,
} from "./limit-verify";

export const JUPITER_TRIGGER_BASE_URL = "https://api.jup.ag/trigger/v1";

export interface SpotLimitOrderView {
  readonly orderKey: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly makingAmount: string;
  readonly takingAmount: string;
  readonly remainingMakingAmount: string;
  readonly remainingTakingAmount: string;
  readonly createdAt: string | null;
  readonly expiredAt: string | null;
  readonly status: string;
}

export interface SpotLimitBuildRequest {
  readonly wallet: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly makingAmount: string;
  readonly takingAmount: string;
  readonly expiredAt?: number | undefined;
}

export interface SpotLimitCancelRequest {
  readonly wallet: string;
  readonly orderKey: string;
}

export interface SpotLimitBuildResponse {
  readonly ticketId: string;
  readonly kind: "create" | "cancel";
  readonly orderKey: string | null;
  readonly transactionB64: string;
  readonly expiresAt: UnixMs;
}

export interface SpotLimitSubmitResponse {
  readonly ticketId: string;
  readonly orderKey: string | null;
  readonly signature: string;
  readonly status: "submitted" | "confirmed";
}

export interface LimitOrderDeps {
  readonly fetchFn: FetchFn;
  readonly rpc: Pick<Rpc, "sendTransaction">;
  readonly clock: Clock;
  readonly log: Logger;
  readonly random: RandomFn;
  readonly apiKey?: Secret | null;
  readonly baseUrl?: string;
}

function triggerHeaders(apiKey: Secret | null | undefined): Record<string, string> {
  const h: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (apiKey != null) h["x-api-key"] = apiKey.reveal();
  return h;
}

const newTicketId = (random: RandomFn): string =>
  `sl_${Buffer.from(random(12)).toString("base64url")}`;

export async function buildSpotLimitOrder(
  deps: LimitOrderDeps,
  store: LimitTicketStore,
  req: SpotLimitBuildRequest,
  signal: AbortSignal,
): Promise<SpotLimitBuildResponse> {
  const base = (deps.baseUrl ?? JUPITER_TRIGGER_BASE_URL).replace(/\/+$/, "");
  const res = await deps.fetchFn(`${base}/createOrder`, {
    method: "POST",
    headers: triggerHeaders(deps.apiKey),
    body: JSON.stringify({
      inputMint: req.inputMint,
      outputMint: req.outputMint,
      maker: req.wallet,
      payer: req.wallet,
      params: {
        makingAmount: req.makingAmount,
        takingAmount: req.takingAmount,
        ...(req.expiredAt !== undefined ? { expiredAt: String(req.expiredAt) } : {}),
      },
      computeUnitPrice: "auto",
    }),
    signal,
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    !res.ok ||
    typeof json?.["transaction"] !== "string" ||
    typeof json?.["requestId"] !== "string"
  ) {
    const detail = typeof json?.["error"] === "string" ? json["error"] : `HTTP ${res.status}`;
    throw new ApiError("upstream_unavailable", `Jupiter Trigger createOrder failed (${detail})`);
  }
  const wire = new Uint8Array(Buffer.from(json["transaction"], "base64"));
  const inspected = inspectLimitWire(wire, req.wallet as Address);
  const ticketId = newTicketId(deps.random);
  const expiresAt = unixMs(deps.clock.now() + LIMIT_TICKET_TTL_MS);
  const orderKey = typeof json["order"] === "string" ? json["order"] : null;
  store.put({
    ticketId,
    kind: "create",
    requestId: json["requestId"],
    orderKey,
    wallet: req.wallet as Address,
    ...inspected,
    expiresAt,
    used: false,
  });
  deps.log.info("order.limit_built", { kind: "create" });
  return { ticketId, kind: "create", orderKey, transactionB64: json["transaction"], expiresAt };
}

export async function buildSpotLimitCancel(
  deps: LimitOrderDeps,
  store: LimitTicketStore,
  req: SpotLimitCancelRequest,
  signal: AbortSignal,
): Promise<SpotLimitBuildResponse> {
  const base = (deps.baseUrl ?? JUPITER_TRIGGER_BASE_URL).replace(/\/+$/, "");
  const res = await deps.fetchFn(`${base}/cancelOrder`, {
    method: "POST",
    headers: triggerHeaders(deps.apiKey),
    body: JSON.stringify({ maker: req.wallet, order: req.orderKey, computeUnitPrice: "auto" }),
    signal,
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    !res.ok ||
    typeof json?.["transaction"] !== "string" ||
    typeof json?.["requestId"] !== "string"
  ) {
    const detail = typeof json?.["error"] === "string" ? json["error"] : `HTTP ${res.status}`;
    throw new ApiError("upstream_unavailable", `Jupiter Trigger cancelOrder failed (${detail})`);
  }
  const wire = new Uint8Array(Buffer.from(json["transaction"], "base64"));
  const inspected = inspectLimitWire(wire, req.wallet as Address);
  const ticketId = newTicketId(deps.random);
  const expiresAt = unixMs(deps.clock.now() + LIMIT_TICKET_TTL_MS);
  store.put({
    ticketId,
    kind: "cancel",
    requestId: json["requestId"],
    orderKey: req.orderKey,
    wallet: req.wallet as Address,
    ...inspected,
    expiresAt,
    used: false,
  });
  deps.log.info("order.limit_built", { kind: "cancel" });
  return {
    ticketId,
    kind: "cancel",
    orderKey: req.orderKey,
    transactionB64: json["transaction"],
    expiresAt,
  };
}

export async function submitSpotLimitOrder(
  deps: LimitOrderDeps,
  store: LimitTicketStore,
  ticketId: string,
  signedTransactionB64: string,
  signal: AbortSignal,
): Promise<SpotLimitSubmitResponse> {
  const ticket = store.get(ticketId);
  if (ticket === null) throw new ApiError("not_found", "Limit order ticket not found or expired");
  if (ticket.used) throw new ApiError("order_state", "Limit order ticket was already submitted");
  if (deps.clock.now() >= ticket.expiresAt) {
    throw new ApiError("order_expired", "Limit order ticket expired");
  }

  const { ourWire, signature: sig58 } = await verifyAndSerializeLimitTx(
    ticket,
    signedTransactionB64,
  );
  ticket.used = true;
  const base = (deps.baseUrl ?? JUPITER_TRIGGER_BASE_URL).replace(/\/+$/, "");

  try {
    const res = await deps.fetchFn(`${base}/execute`, {
      method: "POST",
      headers: triggerHeaders(deps.apiKey),
      body: JSON.stringify({
        requestId: ticket.requestId,
        signedTransaction: Buffer.from(ourWire).toString("base64"),
      }),
      signal,
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && json?.["status"] !== "Failed") {
      const txSig = typeof json?.["signature"] === "string" ? json["signature"] : sig58;
      const confirmed = json?.["status"] === "Success";
      deps.log.info("order.limit_submitted", { kind: ticket.kind, via: "jupiter" });
      return {
        ticketId,
        orderKey: ticket.orderKey,
        signature: txSig,
        status: confirmed ? "confirmed" : "submitted",
      };
    }
  } catch {
    // Fall back to direct Solana RPC submission of our verified wire bytes.
  }

  const rpcSig = await deps.rpc.sendTransaction(ourWire);
  deps.log.info("order.limit_submitted", { kind: ticket.kind, via: "rpc" });
  return { ticketId, orderKey: ticket.orderKey, signature: rpcSig, status: "submitted" };
}

export async function fetchSpotLimitOrders(
  deps: Pick<LimitOrderDeps, "fetchFn" | "apiKey" | "baseUrl">,
  wallet: string,
  signal: AbortSignal,
): Promise<readonly SpotLimitOrderView[]> {
  const base = (deps.baseUrl ?? JUPITER_TRIGGER_BASE_URL).replace(/\/+$/, "");
  const qs = new URLSearchParams({ user: wallet, orderStatus: "active" }).toString();
  const res = await deps.fetchFn(`${base}/getTriggerOrders?${qs}`, {
    headers: triggerHeaders(deps.apiKey),
    signal,
  });
  if (!res.ok)
    throw new ApiError("upstream_unavailable", `Jupiter Trigger orders HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as {
    orders?: Record<string, unknown>[];
  } | null;
  const rows = Array.isArray(json?.orders) ? json.orders : [];
  return rows
    .filter((r) => typeof r["orderKey"] === "string")
    .map((r) => ({
      orderKey: String(r["orderKey"]),
      inputMint: String(r["inputMint"] ?? ""),
      outputMint: String(r["outputMint"] ?? ""),
      makingAmount: String(r["rawMakingAmount"] ?? r["makingAmount"] ?? "0"),
      takingAmount: String(r["rawTakingAmount"] ?? r["takingAmount"] ?? "0"),
      remainingMakingAmount: String(
        r["rawRemainingMakingAmount"] ?? r["remainingMakingAmount"] ?? r["rawMakingAmount"] ?? "0",
      ),
      remainingTakingAmount: String(
        r["rawRemainingTakingAmount"] ?? r["remainingTakingAmount"] ?? r["rawTakingAmount"] ?? "0",
      ),
      createdAt: typeof r["createdAt"] === "string" ? r["createdAt"] : null,
      expiredAt: typeof r["expiredAt"] === "string" ? r["expiredAt"] : null,
      status: typeof r["status"] === "string" ? r["status"] : "Open",
    }));
}
