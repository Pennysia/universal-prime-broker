"use client";

/**
 * Non-custodial client runners for:
 * 1. Spot Limit Orders (Jupiter Trigger build -> Privy signTransaction -> server submit)
 * 2. Spot Smart Fill (sequential micro-slice quote -> build -> ticketMismatch check -> Privy sign -> submit)
 */
import { createApiClient } from "@upb/core/contract/client";
import type { ExecutionMode } from "@upb/core/contract/order";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { type Mint, raw, unixMs } from "@upb/core/model/amount";
import { ticketMismatch } from "../../lib/trade/ticket-check";
import { walletErrorLine } from "../../lib/wallet/copy";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { base64ToBytes, bytesToBase64 } from "./perp-exec";

export interface SpotLimitExecResult {
  readonly ok: boolean;
  readonly signature: string | null;
  readonly orderKey: string | null;
  readonly error: string | null;
}

function readErrorText(body: unknown, fallback: string): string {
  const rec = body as { error?: { message?: string; detail?: { reason?: string } } } | null;
  return rec?.error?.detail?.reason ?? rec?.error?.message ?? fallback;
}

async function signAndSubmitLimitTicket(
  ticket: { ticketId: string; transactionB64: string; expiresAt: number; orderKey: string | null },
  signer: WalletSigner,
  fetchFn: typeof fetch,
): Promise<SpotLimitExecResult> {
  const wire = base64ToBytes(ticket.transactionB64);
  const signed = await signer.signTransaction(wire, unixMs(ticket.expiresAt));
  const submitRes = await fetchFn("/api/v1/orders/limit/submit", {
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
      error: readErrorText(submitJson, `Submit failed (HTTP ${submitRes.status})`),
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

export async function executeSpotLimitOrder(params: {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly makingAmount: string;
  readonly takingAmount: string;
  readonly expiredAt?: number | undefined;
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
}): Promise<SpotLimitExecResult> {
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const buildRes = await fetchFn("/api/v1/orders/limit/build", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        wallet: params.signer.address,
        inputMint: params.inputMint,
        outputMint: params.outputMint,
        makingAmount: params.makingAmount,
        takingAmount: params.takingAmount,
        ...(params.expiredAt !== undefined ? { expiredAt: params.expiredAt } : {}),
      }),
    });
    const buildJson: unknown = await buildRes.json().catch(() => null);
    if (!buildRes.ok || buildJson === null) {
      return {
        ok: false,
        signature: null,
        orderKey: null,
        error: readErrorText(buildJson, `Limit build failed (HTTP ${buildRes.status})`),
      };
    }
    return await signAndSubmitLimitTicket(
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
          : "Limit order failed";
    return { ok: false, signature: null, orderKey: null, error: msg };
  }
}

export async function cancelSpotLimitOrder(params: {
  readonly orderKey: string;
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
}): Promise<SpotLimitExecResult> {
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const buildRes = await fetchFn("/api/v1/orders/limit/cancel", {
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
        error: readErrorText(buildJson, `Cancel build failed (HTTP ${buildRes.status})`),
      };
    }
    return await signAndSubmitLimitTicket(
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
          : "Cancel failed";
    return { ok: false, signature: null, orderKey: params.orderKey, error: msg };
  }
}

export interface SmartFillSliceStatus {
  readonly index: number;
  readonly sellRaw: bigint;
  readonly phase: "pending" | "quoting" | "signing" | "submitted" | "error" | "stopped";
  readonly signature: string | null;
  readonly error: string | null;
}

export async function executeSmartFillSlices(params: {
  readonly sellMint: Mint;
  readonly buyMint: Mint;
  readonly slices: readonly bigint[];
  readonly slippageBps: number;
  readonly executionMode: ExecutionMode;
  readonly signer: WalletSigner;
  readonly isStopped: () => boolean;
  readonly onUpdate: (rows: readonly SmartFillSliceStatus[]) => void;
  readonly fetchFn?: typeof fetch;
}): Promise<{ readonly submitted: number; readonly failed: number }> {
  const api = createApiClient(params.fetchFn ?? fetch, "");
  const rows: SmartFillSliceStatus[] = params.slices.map((sellRaw, index) => ({
    index,
    sellRaw,
    phase: "pending",
    signature: null,
    error: null,
  }));
  const emit = () => params.onUpdate(rows.map((r) => ({ ...r })));
  emit();

  let submitted = 0;
  let failed = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    if (params.isStopped()) {
      rows[i] = { ...row, phase: "stopped" };
      emit();
      continue;
    }
    rows[i] = { ...row, phase: "quoting" };
    emit();
    try {
      const book = await api.quote({
        sell: params.sellMint,
        buy: params.buyMint,
        amount: raw(row.sellRaw),
        slippageBps: params.slippageBps,
        taker: params.signer.address,
      });
      const best = book.offers[0];
      if (best === undefined) throw new Error("No live route for this slice");
      const ticket = await api.build({
        quoteId: book.quoteId,
        offerId: best.id,
        taker: params.signer.address,
        executionMode: params.executionMode,
      });
      const unsigned = decodeBase64(ticket.transaction);
      if (
        unsigned === null ||
        ticketMismatch(ticket, best, params.signer.address, unsigned) !== null
      ) {
        throw new Error("Transaction terms mismatch; aborted before signing");
      }
      rows[i] = { ...row, phase: "signing" };
      emit();
      const signed = await params.signer.signTransaction(unsigned, ticket.expiresAt);
      const order = await api.submit(ticket.orderId, {
        signedTransaction: encodeBase64(signed),
      });
      submitted += 1;
      rows[i] = { ...row, phase: "submitted", signature: order.signature, error: null };
    } catch (err) {
      failed += 1;
      const msg =
        err instanceof WalletError
          ? walletErrorLine(err.code)
          : err instanceof Error
            ? err.message
            : "Slice failed";
      rows[i] = { ...row, phase: "error", error: msg };
      if (err instanceof WalletError && err.code === "rejected") {
        emit();
        for (let j = i + 1; j < rows.length; j += 1) {
          const rem = rows[j];
          if (rem !== undefined) rows[j] = { ...rem, phase: "stopped" };
        }
        break;
      }
    }
    emit();
  }
  return { submitted, failed };
}
