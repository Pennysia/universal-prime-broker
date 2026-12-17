/**
 * Non-custodial perps position close execution helper for `/portfolio`:
 * POST /api/v1/perps/orders/build (action: "close") -> wallet signMessage/signTransaction ->
 * POST /api/v1/perps/orders/:id/submit.
 */
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { unixMs } from "@upb/core/model/amount";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { scaleBaseSizeByBps } from "./perp-risk-math";
import type { PerpsAccountPositionWire, PerpsAccountVenueId } from "./perps-account-api";

export type PerpsClosePhase = "building" | "signing" | "submitting";

interface BuildMessageWire {
  readonly id: string;
  readonly type: string;
  readonly signingBytesB64: string;
  readonly summary: string;
}

type PerpsOrderBuildWire =
  | {
      readonly orderId: string;
      readonly venue: PerpsAccountVenueId;
      readonly action: "close";
      readonly kind: "message";
      readonly messages: readonly BuildMessageWire[];
      readonly expiresAt: number;
    }
  | {
      readonly orderId: string;
      readonly venue: PerpsAccountVenueId;
      readonly action: "close";
      readonly kind: "transaction";
      readonly transactionB64: string;
      readonly expiresAt: number;
    };

interface PerpsOrderSubmitWire {
  readonly orderId: string;
  readonly venue: PerpsAccountVenueId;
  readonly status: "submitted" | "filled";
  readonly venueOrderId: string | null;
  readonly signature: string | null;
}

export type ClosePerpResult =
  | {
      readonly ok: true;
      readonly orderId: string;
      readonly status: "submitted" | "filled";
      readonly venueOrderId: string | null;
      readonly signature: string | null;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface ClosePerpPositionParams {
  readonly position: PerpsAccountPositionWire;
  readonly signer: WalletSigner;
  /** Optional partial close percentage in bps (2500=25%, 5000=50%, 7500=75%, 10000=100%). */
  readonly closeRatioBps?: number;
  readonly fetchFn?: typeof fetch;
  readonly onPhase?: (phase: PerpsClosePhase) => void;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function readErrorMessage(body: unknown, fallback: string): string {
  if (typeof body !== "object" || body === null) return fallback;
  const err = (
    body as {
      readonly error?: {
        readonly message?: unknown;
        readonly detail?: { readonly reason?: unknown };
      };
    }
  ).error;
  if (typeof err?.detail?.reason === "string" && err.detail.reason.trim() !== "") {
    return err.detail.reason.trim();
  }
  if (typeof err?.message === "string" && err.message.trim() !== "") return err.message;
  return fallback;
}

function mapWalletFailure(error: unknown): string {
  if (error instanceof WalletError) {
    if (error.code === "rejected") return "Signature cancelled in wallet.";
    if (error.code === "expired") return "Close ticket expired before signing.";
    if (error.code === "changed") return "Wallet altered transaction bytes — refused.";
    if (error.code === "unsupported") return "Connected wallet does not support message signing.";
    return error.message;
  }
  return error instanceof Error ? error.message : "Could not sign close order.";
}

async function runPerpsOrderPayload(params: {
  readonly buildBody: Record<string, unknown>;
  readonly signer: WalletSigner;
  readonly fetchFn: typeof fetch;
  readonly onPhase?: ((phase: PerpsClosePhase) => void) | undefined;
}): Promise<ClosePerpResult> {
  const { buildBody, signer, fetchFn, onPhase } = params;
  onPhase?.("building");

  let built: PerpsOrderBuildWire;
  try {
    const res = await fetchFn("/api/v1/perps/orders/build", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(buildBody),
    });
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok || typeof body !== "object" || body === null || !("orderId" in body)) {
      return {
        ok: false,
        message: readErrorMessage(body, "Could not prepare perps order right now."),
      };
    }
    built = body as PerpsOrderBuildWire;
  } catch {
    return { ok: false, message: "Could not reach the server to prepare order." };
  }

  onPhase?.("signing");
  let submitPayload:
    | { readonly signatures: readonly { readonly id: string; readonly signature: string }[] }
    | { readonly signedTransaction: string };

  try {
    if (built.kind === "message") {
      if (!Array.isArray(built.messages) || built.messages.length === 0) {
        return { ok: false, message: "Server returned no signing messages." };
      }
      const signatures: { readonly id: string; readonly signature: string }[] = [];
      for (const msg of built.messages) {
        const bytes = decodeBase64(msg.signingBytesB64);
        if (bytes === null) return { ok: false, message: "Server returned invalid signing bytes." };
        const sig = await signer.signMessage(bytes);
        signatures.push({ id: msg.id, signature: encodeBase64(sig) });
      }
      submitPayload = { signatures };
    } else if (built.kind === "transaction") {
      const wire = decodeBase64(built.transactionB64);
      if (wire === null) return { ok: false, message: "Server returned an invalid transaction." };
      const signed = await signer.signTransaction(wire, unixMs(built.expiresAt));
      submitPayload = { signedTransaction: encodeBase64(signed) };
    } else {
      return { ok: false, message: "Unsupported order response kind." };
    }
  } catch (err) {
    return { ok: false, message: mapWalletFailure(err) };
  }

  onPhase?.("submitting");
  try {
    const res = await fetchFn(`/api/v1/perps/orders/${encodeURIComponent(built.orderId)}/submit`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(submitPayload),
    });
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok || typeof body !== "object" || body === null || !("status" in body)) {
      return { ok: false, message: readErrorMessage(body, "Could not submit order.") };
    }
    const submitted = body as PerpsOrderSubmitWire;
    return {
      ok: true,
      orderId: submitted.orderId,
      status: submitted.status,
      venueOrderId: submitted.venueOrderId ?? null,
      signature: submitted.signature ?? null,
    };
  } catch {
    return { ok: false, message: "Network error while submitting order." };
  }
}

/** Builds, signs (message or transaction), and submits a full or partial reduce-only close order. */
export async function closePerpPosition({
  position,
  signer,
  closeRatioBps = 10_000,
  fetchFn = defaultFetch,
  onPhase,
}: ClosePerpPositionParams): Promise<ClosePerpResult> {
  const scaledSize = scaleBaseSizeByBps(position.sizeBase, closeRatioBps) ?? position.sizeBase;
  return runPerpsOrderPayload({
    buildBody: {
      venue: position.venue,
      action: "close",
      symbol: position.symbol,
      side: position.side,
      sizeBase: scaledSize,
      ...(closeRatioBps < 10_000 ? { closeRatioBps } : {}),
      isolated: position.isolated,
      wallet: signer.address,
    },
    signer,
    fetchFn,
    onPhase,
  });
}

/** Builds, signs, and submits native TP/SL updates for an open Pacifica or GMTrade position. */
export async function updatePerpPositionTpsl(params: {
  readonly position: PerpsAccountPositionWire;
  readonly takeProfitPriceUsd?: string;
  readonly stopLossPriceUsd?: string;
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
  readonly onPhase?: (phase: PerpsClosePhase) => void;
}): Promise<ClosePerpResult> {
  const tp = params.takeProfitPriceUsd?.trim() ?? "";
  const sl = params.stopLossPriceUsd?.trim() ?? "";
  if (tp === "" && sl === "") {
    return { ok: false, message: "Enter a Take Profit or Stop Loss USD price." };
  }
  return runPerpsOrderPayload({
    buildBody: {
      venue: params.position.venue,
      action: "tpsl",
      symbol: params.position.symbol,
      side: params.position.side,
      ...(tp !== "" ? { takeProfitPriceUsd: tp } : {}),
      ...(sl !== "" ? { stopLossPriceUsd: sl } : {}),
      wallet: params.signer.address,
    },
    signer: params.signer,
    fetchFn: params.fetchFn ?? defaultFetch,
    onPhase: params.onPhase,
  });
}
