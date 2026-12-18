/**
 * Non-custodial Recurring DCA pipeline via Jupiter Recurring API v1
 * (`https://api.jup.ag/recurring/v1/{createOrder,cancelOrder,execute,getRecurringOrders}`).
 * Every unsigned transaction is inspected for wallet fee-payer identity and zero token approvals
 * (Hard Rule 8), and only our re-serialized exact bytes with a verified Ed25519 signature are sent
 * (Hard Rule 4).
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

export const JUPITER_RECURRING_BASE_URL = "https://api.jup.ag/recurring/v1";
const MAX_SAFE_U64 = BigInt(Number.MAX_SAFE_INTEGER);

export interface SpotDcaOrderView {
  readonly orderKey: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inDeposited: string;
  readonly inWithdrawn: string;
  readonly inUsed: string;
  readonly outReceived: string;
  readonly inAmountPerCycle: string;
  readonly cycleFrequencySec: number;
  readonly createdAt: string | null;
  readonly status: string;
}

export interface SpotDcaBuildRequest {
  readonly wallet: string;
  readonly inputMint: string;
  readonly outputMint: string;
  /** Canonical integer string of total raw input amount across all cycles. */
  readonly inAmount: string;
  readonly numberOfOrders: number;
  /** Interval between cycles in seconds (minimum 60s). */
  readonly intervalSeconds: number;
  readonly minPrice?: number | null | undefined;
  readonly maxPrice?: number | null | undefined;
  readonly startAt?: number | null | undefined;
}

export interface SpotDcaCancelRequest {
  readonly wallet: string;
  readonly orderKey: string;
}

export interface SpotDcaBuildResponse {
  readonly ticketId: string;
  readonly kind: "create" | "cancel";
  readonly orderKey: string | null;
  readonly transactionB64: string;
  readonly expiresAt: UnixMs;
}

export interface SpotDcaSubmitResponse {
  readonly ticketId: string;
  readonly orderKey: string | null;
  readonly signature: string;
  readonly status: "submitted" | "confirmed";
}

export interface DcaOrderDeps {
  readonly fetchFn: FetchFn;
  readonly rpc: Pick<Rpc, "sendTransaction">;
  readonly clock: Clock;
  readonly log: Logger;
  readonly random: RandomFn;
  readonly apiKey?: Secret | null;
  readonly baseUrl?: string;
}

function recurringHeaders(apiKey: Secret | null | undefined): Record<string, string> {
  const h: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (apiKey != null) h["x-api-key"] = apiKey.reveal();
  return h;
}

const newTicketId = (random: RandomFn): string =>
  `sd_${Buffer.from(random(12)).toString("base64url")}`;

export async function buildSpotDcaOrder(
  deps: DcaOrderDeps,
  store: LimitTicketStore,
  req: SpotDcaBuildRequest,
  signal: AbortSignal,
): Promise<SpotDcaBuildResponse> {
  const rawBig = BigInt(req.inAmount);
  if (rawBig <= 0n || rawBig > MAX_SAFE_U64) {
    throw new ApiError("bad_request", "DCA inAmount exceeds supported safe integer bounds");
  }
  const base = (deps.baseUrl ?? JUPITER_RECURRING_BASE_URL).replace(/\/+$/, "");
  const res = await deps.fetchFn(`${base}/createOrder`, {
    method: "POST",
    headers: recurringHeaders(deps.apiKey),
    body: JSON.stringify({
      user: req.wallet,
      inputMint: req.inputMint,
      outputMint: req.outputMint,
      params: {
        time: {
          inAmount: Number(rawBig),
          numberOfOrders: req.numberOfOrders,
          interval: req.intervalSeconds,
          minPrice: req.minPrice ?? null,
          maxPrice: req.maxPrice ?? null,
          startAt: req.startAt ?? null,
        },
      },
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
    throw new ApiError("upstream_unavailable", `Jupiter Recurring createOrder failed (${detail})`);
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
  deps.log.info("order.dca_built", { kind: "create" });
  return { ticketId, kind: "create", orderKey, transactionB64: json["transaction"], expiresAt };
}

export async function buildSpotDcaCancel(
  deps: DcaOrderDeps,
  store: LimitTicketStore,
  req: SpotDcaCancelRequest,
  signal: AbortSignal,
): Promise<SpotDcaBuildResponse> {
  const base = (deps.baseUrl ?? JUPITER_RECURRING_BASE_URL).replace(/\/+$/, "");
  const res = await deps.fetchFn(`${base}/cancelOrder`, {
    method: "POST",
    headers: recurringHeaders(deps.apiKey),
    body: JSON.stringify({
      user: req.wallet,
      order: req.orderKey,
      recurringType: "time",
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
    throw new ApiError("upstream_unavailable", `Jupiter Recurring cancelOrder failed (${detail})`);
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
  deps.log.info("order.dca_built", { kind: "cancel" });
  return {
    ticketId,
    kind: "cancel",
    orderKey: req.orderKey,
    transactionB64: json["transaction"],
    expiresAt,
  };
}

export async function submitSpotDcaOrder(
  deps: DcaOrderDeps,
  store: LimitTicketStore,
  ticketId: string,
  signedTransactionB64: string,
  signal: AbortSignal,
): Promise<SpotDcaSubmitResponse> {
  const ticket = store.get(ticketId);
  if (ticket === null) throw new ApiError("not_found", "DCA order ticket not found or expired");
  if (ticket.used) throw new ApiError("order_state", "DCA order ticket was already submitted");
  if (deps.clock.now() >= ticket.expiresAt) {
    throw new ApiError("order_expired", "DCA order ticket expired");
  }

  const { ourWire, signature: sig58 } = await verifyAndSerializeLimitTx(
    ticket,
    signedTransactionB64,
  );
  ticket.used = true;
  const base = (deps.baseUrl ?? JUPITER_RECURRING_BASE_URL).replace(/\/+$/, "");

  try {
    const res = await deps.fetchFn(`${base}/execute`, {
      method: "POST",
      headers: recurringHeaders(deps.apiKey),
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
      deps.log.info("order.dca_submitted", { kind: ticket.kind, via: "jupiter" });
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
  deps.log.info("order.dca_submitted", { kind: ticket.kind, via: "rpc" });
  return { ticketId, orderKey: ticket.orderKey, signature: rpcSig, status: "submitted" };
}

export async function fetchSpotDcaOrders(
  deps: Pick<DcaOrderDeps, "fetchFn" | "apiKey" | "baseUrl">,
  wallet: string,
  signal: AbortSignal,
): Promise<readonly SpotDcaOrderView[]> {
  const base = (deps.baseUrl ?? JUPITER_RECURRING_BASE_URL).replace(/\/+$/, "");
  const qs = new URLSearchParams({
    user: wallet,
    orderStatus: "active",
    recurringType: "time",
    includeFailedTx: "false",
  }).toString();
  const res = await deps.fetchFn(`${base}/getRecurringOrders?${qs}`, {
    headers: recurringHeaders(deps.apiKey),
    signal,
  });
  if (!res.ok) {
    throw new ApiError("upstream_unavailable", `Jupiter Recurring orders HTTP ${res.status}`);
  }
  const json = (await res.json().catch(() => null)) as {
    time?: Record<string, unknown>[];
  } | null;
  const rows = Array.isArray(json?.time) ? json.time : [];
  return rows
    .filter((r) => typeof r["orderKey"] === "string")
    .map((r) => ({
      orderKey: String(r["orderKey"]),
      inputMint: String(r["inputMint"] ?? ""),
      outputMint: String(r["outputMint"] ?? ""),
      inDeposited: String(r["rawInDeposited"] ?? r["inDeposited"] ?? "0"),
      inWithdrawn: String(r["rawInWithdrawn"] ?? r["inWithdrawn"] ?? "0"),
      inUsed: String(r["rawInUsed"] ?? r["inUsed"] ?? "0"),
      outReceived: String(r["rawOutReceived"] ?? r["outReceived"] ?? "0"),
      inAmountPerCycle: String(r["rawInAmountPerCycle"] ?? r["inAmountPerCycle"] ?? "0"),
      cycleFrequencySec: Number(r["cycleFrequency"] ?? 0) || 0,
      createdAt: typeof r["createdAt"] === "string" ? r["createdAt"] : null,
      status: typeof r["status"] === "string" ? r["status"] : "Active",
    }));
}
