/**
 * Bounded short-TTL ticket store & verification wrapper for Jupiter Trigger Spot Limit orders.
 */
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn } from "@upb/core/model/runtime";
import {
  inspectTriggerTransaction,
  verifyAndSerializeTriggerTx,
} from "@upb/solana/tx/verify-trigger";
import type { Address, Rpc } from "@upb/solana/types";

export const LIMIT_TICKET_TTL_MS = 120_000;
const MAX_LIMIT_TICKETS = 500;
const STRICT_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface StoredLimitTicket {
  readonly ticketId: string;
  readonly kind: "create" | "cancel";
  readonly requestId: string;
  readonly orderKey: string | null;
  readonly wallet: Address;
  readonly sigCount: number;
  readonly extraSignatures: Uint8Array;
  readonly txMessage: Uint8Array;
  readonly expiresAt: UnixMs;
  used: boolean;
}

export interface LimitTicketStore {
  put(ticket: StoredLimitTicket): void;
  get(ticketId: string): StoredLimitTicket | null;
}

export function createLimitTicketStore(clock: Clock): LimitTicketStore {
  const map = new Map<string, StoredLimitTicket>();
  const sweep = () => {
    const now = clock.now();
    for (const [id, item] of map) {
      if (now >= item.expiresAt) map.delete(id);
    }
  };
  return {
    put(ticket) {
      sweep();
      while (map.size >= MAX_LIMIT_TICKETS) {
        const first = map.keys().next().value;
        if (first === undefined) break;
        map.delete(first);
      }
      map.set(ticket.ticketId, ticket);
    },
    get(ticketId) {
      sweep();
      return map.get(ticketId) ?? null;
    },
  };
}

export function inspectLimitWire(wire: Uint8Array, wallet: Address) {
  return inspectTriggerTransaction(wire, wallet);
}

/** Runs pre-sign RPC simulation when available, failing closed on simulation errors (Hard Rule 4). */
export async function simulateTriggerTx(
  rpc: Partial<Pick<Rpc, "simulateTransaction">>,
  wire: Uint8Array,
  label: string,
): Promise<void> {
  if (typeof rpc.simulateTransaction !== "function") return;
  const sim = await rpc.simulateTransaction(wire, []);
  if (sim.err !== null) {
    throw new ApiError("simulation_failed", `${label} transaction failed simulation`, {
      reason: "sim_err",
    });
  }
}

export async function verifyAndSerializeLimitTx(
  ticket: StoredLimitTicket,
  signedTransactionB64: string,
): Promise<{ readonly ourWire: Uint8Array; readonly signature: string }> {
  const trimmed = signedTransactionB64.trim();
  if (trimmed.length === 0 || trimmed.length % 4 !== 0 || !STRICT_B64_RE.test(trimmed)) {
    throw new ApiError("bad_request", "Invalid base64 signed transaction");
  }
  const clientWire = new Uint8Array(Buffer.from(trimmed, "base64"));
  return verifyAndSerializeTriggerTx(ticket, clientWire);
}

/**
 * Claims ticket synchronously (preventing TOCTOU double-submit), verifies exact signed bytes,
 * submits via Jupiter `/execute`, and only falls back to direct RPC for single-signer network/5xx errors.
 */
export async function executeSignedTriggerTicket(args: {
  readonly ticket: StoredLimitTicket;
  readonly signedTransactionB64: string;
  readonly executeUrl: string;
  readonly headers: Record<string, string>;
  readonly fetchFn: FetchFn;
  readonly rpc: Pick<Rpc, "sendTransaction">;
  readonly label: string;
  readonly signal: AbortSignal;
}): Promise<{
  readonly signature: string;
  readonly status: "submitted" | "confirmed";
  readonly via: "jupiter" | "rpc";
}> {
  const { ticket } = args;
  ticket.used = true;
  let ourWire: Uint8Array;
  let sig58: string;
  try {
    const verified = await verifyAndSerializeLimitTx(ticket, args.signedTransactionB64);
    ourWire = verified.ourWire;
    sig58 = verified.signature;
  } catch (err) {
    ticket.used = false;
    throw err;
  }

  let upstreamError: string | null = null;
  try {
    const res = await args.fetchFn(args.executeUrl, {
      method: "POST",
      headers: args.headers,
      body: JSON.stringify({
        requestId: ticket.requestId,
        signedTransaction: Buffer.from(ourWire).toString("base64"),
      }),
      signal: args.signal,
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && json?.["status"] !== "Failed") {
      const txSig = typeof json?.["signature"] === "string" ? json["signature"] : sig58;
      return {
        signature: txSig,
        status: json?.["status"] === "Success" ? "confirmed" : "submitted",
        via: "jupiter",
      };
    }
    if ((res.ok && json?.["status"] === "Failed") || (res.status >= 400 && res.status < 500)) {
      upstreamError =
        typeof json?.["error"] === "string"
          ? json["error"]
          : `${args.label} execute rejected (HTTP ${res.status})`;
    }
  } catch {
    // Network/5xx error: fall back to direct Solana RPC only for single-signer transactions.
  }

  if (upstreamError !== null) {
    throw new ApiError("upstream_unavailable", upstreamError, { reason: "jupiter_execute_failed" });
  }
  if (ticket.sigCount > 1) {
    throw new ApiError(
      "upstream_unavailable",
      `${args.label} relay unavailable for co-signed transaction`,
      { reason: "jupiter_relay_required" },
    );
  }
  const rpcSig = await args.rpc.sendTransaction(ourWire);
  return { signature: rpcSig, status: "submitted", via: "rpc" };
}
