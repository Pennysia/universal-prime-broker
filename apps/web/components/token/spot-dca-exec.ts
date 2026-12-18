"use client";

/**
 * Non-custodial client runners for Recurring DCA (Jupiter Recurring API):
 * build -> wallet signTransaction -> server exact-bytes verify & submit.
 */
import { unixMs } from "@upb/core/model/amount";
import { walletErrorLine } from "../../lib/wallet/copy";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { base64ToBytes, bytesToBase64 } from "./perp-exec";
import type { SpotLimitExecResult } from "./spot-advanced-exec";

function readErrorText(body: unknown, fallback: string): string {
  const rec = body as { error?: { message?: string; detail?: { reason?: string } } } | null;
  return rec?.error?.detail?.reason ?? rec?.error?.message ?? fallback;
}

async function signAndSubmitDcaTicket(
  ticket: { ticketId: string; transactionB64: string; expiresAt: number; orderKey: string | null },
  signer: WalletSigner,
  fetchFn: typeof fetch,
): Promise<SpotLimitExecResult> {
  const wire = base64ToBytes(ticket.transactionB64);
  const signed = await signer.signTransaction(wire, unixMs(ticket.expiresAt));
  const submitRes = await fetchFn("/api/v1/orders/dca/submit", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      ticketId: ticket.ticketId,
      signedTransaction: bytesToBase64(signed),
    }),
  });
  const submitJson: unknown = await submitRes.json().catch(() => null);
  if (!submitRes.ok || submitJson === null) {
    return {
      ok: false,
      signature: null,
      orderKey: ticket.orderKey,
      error: readErrorText(submitJson, `DCA submit failed (HTTP ${submitRes.status})`),
    };
  }
  const res = submitJson as { signature?: string; orderKey?: string | null };
  return {
    ok: true,
    signature: res.signature ?? null,
    orderKey: res.orderKey ?? ticket.orderKey,
    error: null,
  };
}

export async function executeSpotDcaOrder(params: {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: string;
  readonly numberOfOrders: number;
  readonly intervalSeconds: number;
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
}): Promise<SpotLimitExecResult> {
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const buildRes = await fetchFn("/api/v1/orders/dca/build", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        wallet: params.signer.address,
        inputMint: params.inputMint,
        outputMint: params.outputMint,
        inAmount: params.inAmount,
        numberOfOrders: params.numberOfOrders,
        intervalSeconds: params.intervalSeconds,
      }),
    });
    const buildJson: unknown = await buildRes.json().catch(() => null);
    if (!buildRes.ok || buildJson === null) {
      return {
        ok: false,
        signature: null,
        orderKey: null,
        error: readErrorText(buildJson, `DCA build failed (HTTP ${buildRes.status})`),
      };
    }
    return await signAndSubmitDcaTicket(
      buildJson as {
        ticketId: string;
        transactionB64: string;
        expiresAt: number;
        orderKey: string | null;
      },
      params.signer,
      fetchFn,
    );
  } catch (err) {
    const msg =
      err instanceof WalletError
        ? walletErrorLine(err.code)
        : err instanceof Error
          ? err.message
          : "Recurring DCA failed";
    return { ok: false, signature: null, orderKey: null, error: msg };
  }
}

export async function cancelSpotDcaOrder(params: {
  readonly orderKey: string;
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
}): Promise<SpotLimitExecResult> {
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const buildRes = await fetchFn("/api/v1/orders/dca/cancel", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ wallet: params.signer.address, orderKey: params.orderKey }),
    });
    const buildJson: unknown = await buildRes.json().catch(() => null);
    if (!buildRes.ok || buildJson === null) {
      return {
        ok: false,
        signature: null,
        orderKey: params.orderKey,
        error: readErrorText(buildJson, `DCA cancel build failed (HTTP ${buildRes.status})`),
      };
    }
    return await signAndSubmitDcaTicket(
      buildJson as {
        ticketId: string;
        transactionB64: string;
        expiresAt: number;
        orderKey: string | null;
      },
      params.signer,
      fetchFn,
    );
  } catch (err) {
    const msg =
      err instanceof WalletError
        ? walletErrorLine(err.code)
        : err instanceof Error
          ? err.message
          : "Cancel DCA failed";
    return { ok: false, signature: null, orderKey: params.orderKey, error: msg };
  }
}

/** Formats cycle frequency in seconds to a compact human label (e.g. "Daily", "Every 6h"). */
export function formatDcaInterval(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds === 3_600) return "Hourly";
  if (seconds === 86_400) return "Daily";
  if (seconds === 7 * 86_400) return "Weekly";
  if (seconds % 86_400 === 0) return `Every ${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `Every ${seconds / 3_600}h`;
  return `Every ${Math.max(1, Math.round(seconds / 60))}m`;
}
