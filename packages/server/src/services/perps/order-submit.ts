/**
 * Non-custodial Perps order submitter (`POST /api/v1/perps/orders/:id/submit`).
 * - For `kind: "message"` (Pacifica): verifies every Ed25519 signature over the exact stored
 *   canonical signing bytes against the wallet's public key, then relays to Pacifica REST.
 * - For `kind: "transaction"` (Jupiter Perps / Phoenix / Pacifica deposit): verifies exact
 *   stored message bytes & Ed25519 signature via `verifySigned`, then sends our own serialization.
 */
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger, Secret } from "@upb/core/model/runtime";
import { buildBulkSignedOrderBody } from "@upb/solana/perps/bulk";
import { buildPacificaSignedBody, verifyEd25519Message } from "@upb/solana/perps/pacifica";
import type { Sender } from "@upb/solana/send/sender";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { SIGNATURE_BYTES, verifySigned } from "@upb/solana/tx/verify-signed";
import type { Address, Rpc } from "@upb/solana/types";
import { BULK_BASE_URL } from "./adapters/bulk";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import type { PerpsOrderStore } from "./order-store";
import type { PerpsOrderSubmitRequest, PerpsOrderSubmitResponse } from "./order-types";
import { fetchPacifica } from "./pacifica-http";
import { PACIFICA_BASE_URL } from "./venues";

export interface PerpsOrderSubmitDeps {
  readonly store: PerpsOrderStore;
  readonly config?: PerpsConfigSource;
  readonly rpc: Pick<Rpc, "sendTransaction">;
  readonly sender?: Sender | null;
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly log: Logger;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly bulkBaseUrl?: string;
}

const inFlightOrderIds = new Set<string>();

function decodeSignature64(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const b58 = base58Decode(trimmed);
  if (b58 !== null && b58.length === SIGNATURE_BYTES) return b58;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length === SIGNATURE_BYTES) return new Uint8Array(b64);
  }
  return null;
}

export async function submitPerpsOrder(
  deps: PerpsOrderSubmitDeps,
  orderId: string,
  body: PerpsOrderSubmitRequest,
  signal: AbortSignal,
): Promise<PerpsOrderSubmitResponse> {
  const ticket = deps.store.get(orderId);
  if (ticket === null) {
    throw new ApiError("not_found", "Perps order ticket not found");
  }
  const now = deps.clock.now();
  if (now >= ticket.expiresAt) {
    throw new ApiError("quote_expired", "Perps order ticket has expired");
  }
  if (ticket.status !== "built") {
    throw new ApiError("order_state", `Perps order is already ${ticket.status}`);
  }
  if (inFlightOrderIds.has(orderId)) {
    throw new ApiError("order_state", "Perps order submission is already in progress");
  }
  inFlightOrderIds.add(orderId);
  try {
    return await submitPerpsOrderLocked(deps, orderId, ticket, body, signal);
  } finally {
    inFlightOrderIds.delete(orderId);
  }
}

async function submitPerpsOrderLocked(
  deps: PerpsOrderSubmitDeps,
  orderId: string,
  ticket: NonNullable<ReturnType<PerpsOrderSubmitDeps["store"]["get"]>>,
  body: PerpsOrderSubmitRequest,
  signal: AbortSignal,
): Promise<PerpsOrderSubmitResponse> {
  if (deps.config !== undefined) {
    const config = resolvePerpsConfig(deps.config);
    if (config.ordersPaused === true) {
      throw new ApiError("unavailable", "Order execution is paused by operations", {
        reason: "orders_paused",
      });
    }
    if (ticket.action === "open" && !config.perpsEnabled) {
      throw new ApiError("unavailable", "Perpetuals opens are paused", {
        reason: "perps_disabled",
      });
    }
    if (!config.allowedVenues.includes(ticket.venue)) {
      throw new ApiError("policy_refused", `Venue '${ticket.venue}' is not enabled`, {
        code: "venue_not_allowed",
      });
    }
  }

  const walletAddr = ticket.wallet as Address;

  if (ticket.kind === "message") {
    if (!("signatures" in body) || !Array.isArray(body.signatures)) {
      throw new ApiError("bad_request", "Expected signatures array for message ticket");
    }
    const storedMsgs = ticket.messages ?? [];
    if (storedMsgs.length === 0) {
      throw new ApiError("internal", "Ticket missing signing messages");
    }

    const sigById = new Map<string, string>();
    for (const s of body.signatures) sigById.set(s.id, s.signature);

    const verified: { msg: (typeof storedMsgs)[number]; sig58: string }[] = [];

    for (const msg of storedMsgs) {
      const rawSig = sigById.get(msg.id);
      if (rawSig === undefined) {
        throw new ApiError("bad_request", `Missing signature for message '${msg.id}'`);
      }
      const sigBytes = decodeSignature64(rawSig);
      if (sigBytes === null) {
        throw new ApiError("signature_invalid", `Invalid 64-byte signature for '${msg.id}'`);
      }
      const ok = await verifyEd25519Message(msg.signingBytes, sigBytes, walletAddr);
      if (!ok) {
        throw new ApiError("signature_invalid", `Ed25519 signature invalid for '${msg.id}'`);
      }
      verified.push({ msg, sig58: base58Encode(sigBytes) });
    }

    const isBulk = ticket.venue === "bulk";
    const base = isBulk
      ? (deps.bulkBaseUrl ?? BULK_BASE_URL).replace(/\/+$/, "")
      : (deps.pacificaBaseUrl ?? PACIFICA_BASE_URL);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };

    let venueOrderId: string | null = null;

    for (const { msg, sig58 } of verified) {
      if (isBulk) {
        if (msg.bulkBody === undefined) {
          throw new ApiError("internal", "Ticket missing Bulk order payload");
        }
        const res = await deps.fetchFn(`${base}${msg.endpoint}`, {
          method: "POST",
          headers: { ...headers, "x-bulk-sig-mode": msg.sigMode ?? "base58" },
          body: JSON.stringify(buildBulkSignedOrderBody(msg.bulkBody, ticket.wallet, sig58)),
          signal,
        });
        const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const respData = (json?.["response"] as Record<string, unknown> | undefined)?.["data"] as
          | Record<string, unknown>
          | undefined;
        const statuses = Array.isArray(respData?.["statuses"])
          ? (respData["statuses"] as Record<string, unknown>[])
          : [];
        const errRow = statuses.find(
          (s) => s?.["status"] === "error" || typeof s?.["error"] === "string",
        );
        const bulkErr =
          typeof errRow?.["error"] === "string"
            ? errRow["error"].trim()
            : typeof json?.["error"] === "string"
              ? json["error"].trim()
              : null;
        if (!res.ok || json?.["status"] === "err" || errRow !== undefined) {
          deps.store.complete(orderId, { status: "failed" });
          const detail = bulkErr !== null && bulkErr !== "" ? `: ${bulkErr}` : ` (${res.status})`;
          throw new ApiError(
            "upstream_unavailable",
            `Bulk rejected ${msg.type}${detail}`,
            bulkErr !== null && bulkErr !== "" ? { reason: bulkErr } : undefined,
          );
        }
        const oid =
          statuses[0]?.["oid"] ??
          (statuses[0]?.["filled"] as Record<string, unknown> | undefined)?.["oid"] ??
          (statuses[0]?.["resting"] as Record<string, unknown> | undefined)?.["oid"];
        if (typeof oid === "string" || typeof oid === "number") venueOrderId = String(oid);
        continue;
      }

      if (msg.payload === undefined) {
        throw new ApiError("internal", "Ticket missing Pacifica payload");
      }
      const res = await fetchPacifica(
        deps.fetchFn,
        `${base}${msg.endpoint}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(buildPacificaSignedBody(msg.payload, ticket.wallet, sig58)),
          signal,
        },
        deps.pacificaApiKey,
      );
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const upstreamError =
        typeof json?.["error"] === "string" && json["error"].trim() !== ""
          ? json["error"].trim()
          : typeof json?.["message"] === "string" && json["message"].trim() !== ""
            ? json["message"].trim()
            : null;
      if (!res.ok || json?.["success"] === false) {
        deps.store.complete(orderId, { status: "failed" });
        const detail = upstreamError !== null ? `: ${upstreamError}` : ` (${res.status})`;
        throw new ApiError(
          "upstream_unavailable",
          `Pacifica rejected ${msg.type}${detail}`,
          upstreamError !== null ? { reason: upstreamError } : undefined,
        );
      }
      const data =
        json !== null && typeof json["data"] === "object" && json["data"] !== null
          ? (json["data"] as Record<string, unknown>)
          : json;
      const rawOrderId = data?.["order_id"];
      if (typeof rawOrderId === "string" || typeof rawOrderId === "number") {
        venueOrderId = String(rawOrderId);
      }
    }

    const isImmediateFill =
      (ticket.action === "open" || ticket.action === "close") &&
      ticket.review.orderType !== "limit";
    const finalStatus: "submitted" | "filled" = isImmediateFill ? "filled" : "submitted";
    // Off-chain message signatures are not Solana transaction hashes; keep `signature: null`
    // so UI renders `venueOrderId` rather than a 404 Solscan link.
    deps.store.complete(orderId, {
      status: finalStatus,
      venueOrderId,
      signature: null,
    });
    deps.log.info("order.perps_submitted", {
      venue: ticket.venue,
      action: ticket.action,
      status: finalStatus,
    });
    return {
      orderId,
      venue: ticket.venue,
      status: finalStatus,
      venueOrderId,
      signature: null,
    };
  }

  // Transaction ticket: verify exact stored message bytes & send our own serialization.
  if (!("signedTransaction" in body) || typeof body.signedTransaction !== "string") {
    throw new ApiError("bad_request", "Expected signedTransaction for transaction ticket");
  }
  if (ticket.txMessage === undefined) {
    throw new ApiError("internal", "Ticket missing stored transaction message");
  }
  const clientWire = new Uint8Array(Buffer.from(body.signedTransaction.trim(), "base64"));
  const sig = await verifySigned(clientWire, ticket.txMessage, walletAddr);
  const ourWire = signedTransaction(sig, ticket.txMessage);
  const sig58 = base58Encode(sig);

  if (deps.sender != null) {
    const sendMax = ticket.executionMode === "mev_protect" ? deps.sender.sendMax : undefined;
    try {
      await (sendMax !== undefined ? sendMax(ourWire) : deps.sender.send(ourWire));
    } catch {
      await deps.rpc.sendTransaction(ourWire);
    }
  } else {
    await deps.rpc.sendTransaction(ourWire);
  }

  deps.store.complete(orderId, { status: "submitted", signature: sig58 });
  deps.log.info("order.perps_submitted", {
    venue: ticket.venue,
    action: ticket.action,
    status: "submitted",
  });
  return {
    orderId,
    venue: ticket.venue,
    status: "submitted",
    venueOrderId: null,
    signature: sig58,
  };
}
