/**
 * Bundle submission helper: routes 2–5 signed spot orders through atomic
 * `POST /api/v1/orders/bundle/submit` (Helius-proxied Jito bundle with automatic server
 * fallback on non-Helius RPCs), and falls back to per-leg `POST /api/v1/orders/:id/submit`
 * when submitting 1 or >5 legs.
 */
import type { ApiClient } from "@upb/core/contract/client";
import { errorCodeOf } from "@upb/core/contract/errors";
import { encodeBase64 } from "@upb/core/contract/transaction";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import { WalletError } from "../../lib/wallet/signing";
import { type BundleLegState, describeBundleError } from "./bundle-math";

const MAX_ATOMIC_BUNDLE_LEGS = 5;

export interface BuiltBundleEntry {
  readonly idx: number;
  readonly ticket: BuildTicket;
  readonly unsigned: Uint8Array;
}

export interface BundleSubmitOutcome {
  readonly ok: boolean;
  readonly atomic: boolean;
  readonly bundleId: string | null;
  readonly submittedCount: number;
  readonly failedCount: number;
  readonly summaryError: string | null;
}

async function submitIndividualLegs(params: {
  readonly api: Pick<ApiClient, "submit">;
  readonly entries: readonly BuiltBundleEntry[];
  readonly signedList: readonly Uint8Array[];
  readonly state: BundleLegState[];
  readonly now: () => number;
  readonly emit: () => void;
}): Promise<BundleSubmitOutcome> {
  const { api, entries, signedList, state, now, emit } = params;
  let submittedCount = 0;
  let failedCount = 0;

  await Promise.all(
    entries.map(async (entry, i) => {
      const cur = state[entry.idx];
      const signed = signedList[i];
      if (cur === undefined || signed === undefined) return;
      state[entry.idx] = { ...cur, phase: "submitting" };
      emit();
      try {
        if (now() >= entry.ticket.expiresAt) {
          throw new WalletError("expired", "Order ticket expired before submission.");
        }
        const order: OrderView = await api.submit(entry.ticket.orderId, {
          signedTransaction: encodeBase64(signed),
        });
        submittedCount += 1;
        state[entry.idx] = {
          ...cur,
          phase: "submitted",
          orderId: order.orderId,
          signature: order.signature,
          error: null,
        };
      } catch (err) {
        failedCount += 1;
        state[entry.idx] = { ...cur, phase: "error", error: describeBundleError(err, "submit") };
      }
      emit();
    }),
  );

  return {
    ok: failedCount === 0 && submittedCount > 0,
    atomic: false,
    bundleId: null,
    submittedCount,
    failedCount,
    summaryError:
      failedCount > 0
        ? `${submittedCount} of ${entries.length} swaps submitted; ${failedCount} failed.`
        : null,
  };
}

export async function submitSignedBundle(params: {
  readonly api: Pick<ApiClient, "submit" | "submitBundle">;
  readonly entries: readonly BuiltBundleEntry[];
  readonly signedList: readonly Uint8Array[];
  readonly state: BundleLegState[];
  readonly now: () => number;
  readonly emit: () => void;
}): Promise<BundleSubmitOutcome> {
  const { api, entries, signedList, state, now, emit } = params;
  if (
    api.submitBundle === undefined ||
    entries.length < 2 ||
    entries.length > MAX_ATOMIC_BUNDLE_LEGS
  ) {
    return submitIndividualLegs(params);
  }

  for (const entry of entries) {
    const cur = state[entry.idx];
    if (cur !== undefined) state[entry.idx] = { ...cur, phase: "submitting" };
  }
  emit();

  const expired = entries.some((entry) => now() >= entry.ticket.expiresAt);
  if (expired) {
    const msg = describeBundleError(
      new WalletError("expired", "Order ticket expired before submission."),
      "submit",
    );
    for (const entry of entries) {
      const cur = state[entry.idx];
      if (cur !== undefined) state[entry.idx] = { ...cur, phase: "error", error: msg };
    }
    emit();
    return {
      ok: false,
      atomic: false,
      bundleId: null,
      submittedCount: 0,
      failedCount: entries.length,
      summaryError: msg,
    };
  }

  try {
    const orders = entries.map((entry, i) => ({
      orderId: entry.ticket.orderId,
      signedTransaction: encodeBase64(signedList[i] ?? new Uint8Array()),
    }));
    const res = await api.submitBundle({ orders });
    let submittedCount = 0;
    let failedCount = 0;
    entries.forEach((entry, i) => {
      const cur = state[entry.idx];
      const view = res.orders[i];
      if (cur === undefined || view === undefined) return;
      if (view.state === "failed" || view.state === "expired") {
        failedCount += 1;
        state[entry.idx] = {
          ...cur,
          phase: "error",
          orderId: view.orderId,
          signature: view.signature,
          error: view.failure ?? "Bundle leg failed before landing.",
        };
      } else {
        submittedCount += 1;
        state[entry.idx] = {
          ...cur,
          phase: "submitted",
          orderId: view.orderId,
          signature: view.signature,
          error: null,
        };
      }
    });
    emit();
    return {
      ok: failedCount === 0 && submittedCount > 0,
      atomic: res.atomic,
      bundleId: res.bundleId,
      submittedCount,
      failedCount,
      summaryError:
        failedCount > 0
          ? `${submittedCount} of ${entries.length} swaps submitted; ${failedCount} failed.`
          : null,
    };
  } catch (err) {
    if (errorCodeOf(err) === "not_found") {
      return submitIndividualLegs(params);
    }
    const msg = describeBundleError(err, "submit");
    for (const entry of entries) {
      const cur = state[entry.idx];
      if (cur !== undefined) state[entry.idx] = { ...cur, phase: "error", error: msg };
    }
    emit();
    return {
      ok: false,
      atomic: false,
      bundleId: null,
      submittedCount: 0,
      failedCount: entries.length,
      summaryError: msg,
    };
  }
}
