/**
 * POST /api/v1/orders/bundle/submit: atomic Helius-proxied Jito bundle submission for 2–5
 * signed spot orders from the same taker.
 *
 * Every leg passes the exact same `verifyAndClaim` (exact stored bytes + ed25519) and
 * `recheckSigned` (pre-send simulation + effects check) gates as single-order submit.
 * If any leg is refused before send, every earlier claimed leg in the batch is aborted
 * (`refused_before_send`) so nothing is partially broadcast.
 *
 * When the configured RPC supports `sendBundle`, all claimed legs are submitted together as
 * one atomic bundle. When the RPC does not implement `sendBundle` (`-32601` / unsupported),
 * submission falls back cleanly to per-leg `sendOwn` and reports `atomic: false`.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Logger } from "@upb/core/model/runtime";
import { SENDER_MAX_MIN_TIP_LAMPORTS } from "@upb/solana/constants";
import { isBundleUnsupportedError, MAX_BUNDLE_TXS } from "@upb/solana/send/bundle";
import type { Rpc } from "@upb/solana/types";
import type { StoredOrder } from "../../../apis";
import { applyEvent } from "../transition";
import { type SendDeps, sendOwn } from "./send";
import { type RecheckDeps, recheckSigned } from "./simulate";
import { type VerifyDeps, verifyAndClaim } from "./verify";

export interface BundleSubmitItem {
  readonly orderId: string;
  readonly signed: Uint8Array;
}

export interface BundleSubmitDeps {
  store: VerifyDeps["store"] & RecheckDeps["store"];
  rpc: RecheckDeps["rpc"] & SendDeps["rpc"] & Partial<Pick<Rpc, "sendBundle">>;
  sender: SendDeps["sender"];
  gateway?: SendDeps["gateway"];
  contexts: RecheckDeps["contexts"];
  clock: VerifyDeps["clock"];
  log: Logger;
  onSent(): void;
}

export interface BundleSubmitResult {
  readonly atomic: boolean;
  readonly bundleId: string | null;
  readonly orders: readonly StoredOrder[];
}

function cancelledBeforeSend(): ApiError {
  return new ApiError(
    "deadline_exceeded",
    "The bundle submit request was cancelled; nothing was sent",
    {
      sent: false,
    },
  );
}

function abortLegs(deps: BundleSubmitDeps, orderIds: readonly string[]): void {
  const now = deps.clock.now();
  for (const orderId of orderIds) {
    deps.store.update(orderId, (current) =>
      current.state === "submitting"
        ? applyEvent(current, { kind: "refused_before_send" }, now)
        : current,
    );
  }
}

async function sendIndividually(
  deps: BundleSubmitDeps,
  legs: readonly { index: number; order: StoredOrder }[],
  results: StoredOrder[],
): Promise<boolean> {
  let anySent = false;
  await Promise.all(
    legs.map(async ({ index, order }) => {
      const latest = deps.store.get(order.id);
      if (latest === null || latest.state !== "submitting") {
        if (latest !== null) results[index] = latest;
        return;
      }
      const mevProtect = (deps.contexts.get(order.id)?.tip ?? 0n) >= SENDER_MAX_MIN_TIP_LAMPORTS;
      const { outcome } = await sendOwn(deps, latest, { mevProtect });
      const event =
        outcome === "sent" ? ({ kind: "sent" } as const) : ({ kind: "send_refused" } as const);
      const next = deps.store.update(order.id, (current) =>
        current.state === "submitting" ? applyEvent(current, event, deps.clock.now()) : current,
      );
      if (outcome === "sent") anySent = true;
      results[index] = next ?? latest;
    }),
  );
  return anySent;
}

export async function submitOrderBundle(
  deps: BundleSubmitDeps,
  items: readonly BundleSubmitItem[],
  signal?: AbortSignal,
): Promise<BundleSubmitResult> {
  if (signal?.aborted) throw cancelledBeforeSend();
  if (items.length < 2 || items.length > MAX_BUNDLE_TXS) {
    throw new ApiError("bad_request", `Bundle requires 2 to ${MAX_BUNDLE_TXS} orders`, {
      sent: false,
    });
  }

  const seen = new Set<string>();
  let taker: string | null = null;
  for (const item of items) {
    if (seen.has(item.orderId)) {
      throw new ApiError("bad_request", "Duplicate orderId in bundle", { sent: false });
    }
    seen.add(item.orderId);
    const existing = deps.store.get(item.orderId);
    if (existing === null) {
      throw new ApiError("not_found", "No such order", { orderId: item.orderId, sent: false });
    }
    if (taker === null) taker = existing.taker;
    else if (existing.taker !== taker) {
      throw new ApiError("bad_request", "All bundle orders must belong to the same wallet", {
        sent: false,
      });
    }
  }

  const results: StoredOrder[] = new Array<StoredOrder>(items.length);
  const claimedIds: string[] = [];
  const toSend: { index: number; order: StoredOrder; wire: Uint8Array }[] = [];

  try {
    for (let i = 0; i < items.length; i += 1) {
      if (signal?.aborted) throw cancelledBeforeSend();
      const item = items[i];
      if (item === undefined) continue;
      const verified = await verifyAndClaim(deps, item.orderId, item.signed);
      if (verified.kind === "repeat") {
        results[i] = verified.order;
        continue;
      }
      claimedIds.push(item.orderId);
      const checked = await recheckSigned(deps, verified.order, verified.wire);
      if (checked.kind === "on_chain") {
        results[i] = deps.store.get(item.orderId) ?? verified.order;
        deps.onSent();
        continue;
      }
      const latest = deps.store.get(item.orderId);
      if (latest === null) {
        throw new ApiError("order_expired", "An order expired before bundle submission", {
          orderId: item.orderId,
          sent: false,
        });
      }
      if (latest.state !== "submitting") {
        results[i] = latest;
        continue;
      }
      toSend.push({ index: i, order: latest, wire: verified.wire });
      results[i] = latest;
    }
  } catch (thrown) {
    abortLegs(deps, claimedIds);
    throw thrown;
  }

  if (toSend.length === 0) {
    return { atomic: false, bundleId: null, orders: results };
  }

  if (toSend.length >= 2 && deps.rpc.sendBundle !== undefined) {
    try {
      const bundleId = await deps.rpc.sendBundle(toSend.map((leg) => leg.wire));
      const now = deps.clock.now();
      for (const leg of toSend) {
        const next = deps.store.update(leg.order.id, (current) =>
          current.state === "submitting" ? applyEvent(current, { kind: "sent" }, now) : current,
        );
        results[leg.index] = next ?? leg.order;
      }
      deps.log.info("order.bundle_sent", { legs: toSend.length, atomic: true });
      deps.onSent();
      return { atomic: true, bundleId, orders: results };
    } catch (err) {
      if (!isBundleUnsupportedError(err)) {
        const isRefusal =
          err instanceof ApiError &&
          err.detail?.["reason"] === "rpc_error" &&
          err.detail?.["code"] !== -32005;
        const event = isRefusal ? ({ kind: "send_refused" } as const) : ({ kind: "sent" } as const);
        const now = deps.clock.now();
        for (const leg of toSend) {
          const next = deps.store.update(leg.order.id, (current) =>
            current.state === "submitting" ? applyEvent(current, event, now) : current,
          );
          results[leg.index] = next ?? leg.order;
        }
        deps.log.warn("order.bundle_failed", {
          legs: toSend.length,
          refused: isRefusal,
        });
        if (!isRefusal) deps.onSent();
        return { atomic: true, bundleId: null, orders: results };
      }
      deps.log.info("order.bundle_fallback", { legs: toSend.length, reason: "unsupported" });
    }
  }

  const anySent = await sendIndividually(deps, toSend, results);
  deps.log.info("order.bundle_sent", { legs: toSend.length, atomic: false });
  if (anySent) deps.onSent();
  return { atomic: false, bundleId: null, orders: results };
}
