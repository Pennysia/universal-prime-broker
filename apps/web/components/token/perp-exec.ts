"use client";

/**
 * Non-custodial Perps order execution client for `/t/[symbol]`:
 * 1. `POST /api/v1/perps/orders/build`
 * 2. Sign exact message bytes (`signMessage`) or exact tx wire bytes (`signTransaction`)
 * 3. `POST /api/v1/perps/orders/:id/submit`
 * Never holds user keys and never sends transactions from the browser.
 */

import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { walletErrorLine } from "../../lib/wallet/copy";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import type { PerpsPreviewResponse, PerpsSide, PerpsVenueId } from "./provider-groups";

export type PerpsOrderAction = "open" | "close" | "deposit" | "withdraw" | "tpsl" | "cancel";

export interface PerpsOrderBuildRequest {
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly side?: PerpsSide;
  readonly orderType?: "market" | "limit";
  readonly limitPriceUsd?: string;
  readonly tif?: "GTC" | "IOC" | "ALO";
  readonly takeProfitPriceUsd?: string;
  readonly stopLossPriceUsd?: string;
  readonly collateralUsd?: string;
  readonly leverage?: number;
  readonly sizeBase?: string;
  readonly closeRatioBps?: number;
  readonly venueOrderId?: string;
  readonly isolated?: boolean;
  readonly executionMode?: "standard" | "mev_protect";
  readonly wallet: string;
}

export interface PerpsSignableMessage {
  readonly id: string;
  readonly type: string;
  readonly signingBytesB64: string;
  readonly summary: string;
}

export interface PerpsOrderReview {
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly side: PerpsSide | null;
  readonly collateralUsd: string | null;
  readonly sizeUsd: string | null;
  readonly sizeBase: string | null;
  readonly leverage: number | null;
  readonly entryPriceUsd: string | null;
  readonly estFeeUsd: string | null;
  readonly estLiquidationPriceUsd: string | null;
  readonly summary: string;
}

export type PerpsOrderBuildResponse =
  | {
      readonly orderId: string;
      readonly venue: PerpsVenueId;
      readonly action: PerpsOrderAction;
      readonly kind: "message";
      readonly messages: readonly PerpsSignableMessage[];
      readonly expiresAt: UnixMs;
      readonly review: PerpsOrderReview;
    }
  | {
      readonly orderId: string;
      readonly venue: PerpsVenueId;
      readonly action: PerpsOrderAction;
      readonly kind: "transaction";
      readonly transactionB64: string;
      readonly messageHash: string;
      readonly expiresAt: UnixMs;
      readonly review: PerpsOrderReview;
    };

export interface PerpsOrderSubmitResponse {
  readonly orderId: string;
  readonly venue: PerpsVenueId;
  readonly status: "submitted" | "filled";
  readonly venueOrderId: string | null;
  readonly signature: string | null;
}

export type PerpExecState =
  | { readonly phase: "idle" }
  | { readonly phase: "building"; readonly label: string }
  | { readonly phase: "signing"; readonly label: string; readonly summary: string }
  | { readonly phase: "submitting"; readonly label: string }
  | {
      readonly phase: "done";
      readonly action: PerpsOrderAction;
      readonly venue: PerpsVenueId;
      readonly orderId: string;
      readonly status: "submitted" | "filled";
      readonly signature: string | null;
      readonly venueOrderId: string | null;
      readonly summary: string;
    }
  | { readonly phase: "error"; readonly message: string };

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

interface ErrorEnvelope {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly detail?: { readonly reason?: string };
  };
}

function extractApiError(body: unknown, status: number): string {
  const env = body as ErrorEnvelope | null;
  const reason = env?.error?.detail?.reason;
  const message = env?.error?.message;
  if (typeof reason === "string" && reason.trim().length > 0) return reason;
  if (typeof message === "string" && message.trim().length > 0) return message;
  return `Order request failed (HTTP ${status})`;
}

export async function fetchPerpsPreview(
  body: { symbol: string; side: PerpsSide; collateralUsd: string; leverage: number },
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<PerpsPreviewResponse> {
  const res = await fetchFn("/api/v1/perps/preview", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = (await res.json().catch(() => null)) as
    | PerpsPreviewResponse
    | { error?: { reason?: string; message?: string; detail?: { reason?: string } } }
    | null;
  if (!res.ok) {
    const msg =
      parsed && "error" in parsed
        ? (parsed.error?.detail?.reason ??
          parsed.error?.reason ??
          parsed.error?.message ??
          `HTTP ${res.status}`)
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return parsed as PerpsPreviewResponse;
}

/**
 * Runs the full non-custodial build → wallet sign → server submit lifecycle for a Perps action.
 */
export async function executePerpAction(
  req: PerpsOrderBuildRequest,
  signer: WalletSigner,
  onState: (state: PerpExecState) => void,
  fetchFn: typeof fetch = fetch,
): Promise<PerpsOrderSubmitResponse | null> {
  try {
    onState({ phase: "building", label: "Preparing & checking order…" });
    const buildRes = await fetchFn("/api/v1/perps/orders/build", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(req),
    });
    const buildBody: unknown = await buildRes.json().catch(() => null);
    if (!buildRes.ok || buildBody === null) {
      onState({ phase: "error", message: extractApiError(buildBody, buildRes.status) });
      return null;
    }
    const built = buildBody as PerpsOrderBuildResponse;

    onState({
      phase: "signing",
      label: "Confirm in your wallet…",
      summary: built.review.summary,
    });

    let submitBody: Record<string, unknown>;
    if (built.kind === "message") {
      const signatures: { id: string; signature: string }[] = [];
      for (const msg of built.messages) {
        const sigBytes = await signer.signMessage(base64ToBytes(msg.signingBytesB64));
        signatures.push({ id: msg.id, signature: bytesToBase64(sigBytes) });
      }
      submitBody = { signatures };
    } else {
      const wire = base64ToBytes(built.transactionB64);
      const signed = await signer.signTransaction(wire, unixMs(built.expiresAt));
      submitBody = { signedTransaction: bytesToBase64(signed) };
    }

    onState({ phase: "submitting", label: "Submitting…" });
    const submitRes = await fetchFn(
      `/api/v1/perps/orders/${encodeURIComponent(built.orderId)}/submit`,
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(submitBody),
      },
    );
    const submitJson: unknown = await submitRes.json().catch(() => null);
    if (!submitRes.ok || submitJson === null) {
      onState({ phase: "error", message: extractApiError(submitJson, submitRes.status) });
      return null;
    }
    const submitted = submitJson as PerpsOrderSubmitResponse;
    onState({
      phase: "done",
      action: built.action,
      venue: built.venue,
      orderId: submitted.orderId,
      status: submitted.status,
      signature: submitted.signature,
      venueOrderId: submitted.venueOrderId,
      summary: built.review.summary,
    });
    return submitted;
  } catch (err: unknown) {
    const message =
      err instanceof WalletError
        ? walletErrorLine(err.code)
        : err instanceof Error
          ? err.message
          : "Order execution failed";
    onState({ phase: "error", message });
    return null;
  }
}
