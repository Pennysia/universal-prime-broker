/**
 * Parallel spot quoting (`GET /api/v1/quote`) and batch-signed one-checkout execution
 * (`POST /api/v1/orders` -> `signer.signAllTransactions` -> `POST /api/v1/orders/:id/submit`).
 */
import { createApiClient } from "@upb/core/contract/client";
import { errorCodeOf } from "@upb/core/contract/errors";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { raw, type Wallet } from "@upb/core/model/amount";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import type { EnrichedToken } from "../../lib/market/catalog";
import { ticketMismatch } from "../../lib/trade/ticket-check";
import { type SignTransactionItem, WalletError, type WalletSigner } from "../../lib/wallet/signing";
import {
  type BundleLegState,
  DEFAULT_BUNDLE_SLIPPAGE_BPS,
  describeBundleError,
  initialBundleLegs,
  MIN_LEG_USDC_RAW,
  sleepAbortable,
  USDC_MINT,
} from "./bundle-math";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const QUOTE_CONCURRENCY = 3;
const RATE_LIMIT_RETRY_MS = 1_200;

export interface FetchBundleQuotesParams {
  readonly tokens: readonly EnrichedToken[];
  readonly parts: readonly bigint[];
  readonly taker: Wallet | null;
  readonly slippageBps?: number;
  readonly concurrency?: number;
  readonly retryDelayMs?: number;
  readonly onProgress?: (legs: readonly BundleLegState[]) => void;
  readonly fetchFn?: typeof fetch;
  readonly signal?: AbortSignal;
}

/** Fetches paced spot quotes from USDC into every constituent token (bounded concurrency + 429 retry). */
export async function fetchBundleQuotes({
  tokens,
  parts,
  taker,
  slippageBps = DEFAULT_BUNDLE_SLIPPAGE_BPS,
  concurrency = QUOTE_CONCURRENCY,
  retryDelayMs = RATE_LIMIT_RETRY_MS,
  onProgress,
  fetchFn = defaultFetch,
  signal,
}: FetchBundleQuotesParams): Promise<readonly BundleLegState[]> {
  const api = createApiClient(fetchFn, "");
  const results: BundleLegState[] = initialBundleLegs(tokens, parts).map((leg) => ({
    ...leg,
    phase: "quoting",
  }));

  const quoteLeg = async (idx: number): Promise<BundleLegState> => {
    const token = tokens[idx];
    const base = results[idx];
    if (token === undefined || base === undefined) {
      throw new Error("bundle-exec: leg index out of bounds");
    }
    const failedBase: BundleLegState = { ...base, phase: "error" };
    if (token.mint === USDC_MINT) return { ...failedBase, error: "Token is already USDC." };
    if (base.sellRaw < MIN_LEG_USDC_RAW) {
      return { ...failedBase, error: "Allocation below $1.00 minimum." };
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const book = await api.quote(
          {
            sell: USDC_MINT,
            buy: token.mint,
            amount: raw(base.sellRaw),
            slippageBps,
            taker,
          },
          signal === undefined ? undefined : { signal },
        );
        const best = book.offers[0];
        if (best === undefined) return { ...failedBase, error: "No live route returned." };
        return {
          ...base,
          phase: "quoted",
          quoteId: book.quoteId,
          offerId: best.id,
          provider: best.provider,
          expectedOutRaw: best.out.raw,
          minOutRaw: best.floor.raw,
          error: null,
        };
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt === 0 && errorCodeOf(err) === "rate_limited") {
          await sleepAbortable(retryDelayMs, signal);
          continue;
        }
        return { ...failedBase, error: describeBundleError(err, "read") };
      }
    }
    return { ...failedBase, error: "Too many requests; try again shortly." };
  };

  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tokens.length));
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      const idx = cursor;
      cursor += 1;
      if (idx >= tokens.length) return;
      results[idx] = await quoteLeg(idx);
      onProgress?.(results.map((leg) => ({ ...leg })));
    }
  });
  await Promise.all(workers);
  return results;
}

export interface ExecuteBundleCheckoutParams {
  readonly legs: readonly BundleLegState[];
  readonly signer: WalletSigner;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly onUpdate: (legs: readonly BundleLegState[]) => void;
}

export interface BundleCheckoutResult {
  readonly ok: boolean;
  readonly submittedCount: number;
  readonly failedCount: number;
  readonly summaryError: string | null;
}

/**
 * Builds every quoted leg order, signs the full batch via `signer.signAllTransactions`,
 * and submits each signed order to `/api/v1/orders/:id/submit`.
 */
export async function executeBundleCheckout({
  legs,
  signer,
  fetchFn = defaultFetch,
  now = Date.now,
  onUpdate,
}: ExecuteBundleCheckoutParams): Promise<BundleCheckoutResult> {
  const api = createApiClient(fetchFn, "");
  const state: BundleLegState[] = legs.map((leg) => ({ ...leg }));
  const emit = () => onUpdate(state.map((leg) => ({ ...leg })));

  const quotedIndices = state
    .map((leg, i) => (leg.phase === "quoted" && leg.quoteId && leg.offerId ? i : -1))
    .filter((i) => i >= 0);

  if (quotedIndices.length === 0) {
    return {
      ok: false,
      submittedCount: 0,
      failedCount: state.length,
      summaryError: "Preview live quotes before buying this bundle.",
    };
  }

  for (const idx of quotedIndices) {
    const cur = state[idx];
    if (cur !== undefined) state[idx] = { ...cur, phase: "building", error: null };
  }
  emit();

  const builtEntries: { idx: number; ticket: BuildTicket; unsigned: Uint8Array }[] = [];
  let buildFailures = 0;

  await Promise.all(
    quotedIndices.map(async (idx) => {
      const leg = state[idx];
      if (leg === undefined || leg.quoteId === null || leg.offerId === null) return;
      try {
        const ticket = await api.build({
          quoteId: leg.quoteId,
          offerId: leg.offerId,
          taker: signer.address,
        });
        const unsigned = decodeBase64(ticket.transaction);
        const mismatch =
          unsigned === null ||
          leg.provider === null ||
          leg.expectedOutRaw === null ||
          leg.minOutRaw === null
            ? "offer"
            : ticketMismatch(
                ticket,
                {
                  id: leg.offerId,
                  provider: leg.provider,
                  sell: { mint: USDC_MINT, raw: raw(leg.sellRaw) },
                  out: { mint: leg.mint, raw: leg.expectedOutRaw },
                  floor: { raw: leg.minOutRaw, enforcedBy: "lighthouse" },
                },
                signer.address,
                unsigned,
              );
        if (unsigned === null || mismatch !== null) {
          throw new Error(`Refused transaction (${mismatch}): did not match quoted offer.`);
        }
        builtEntries.push({ idx, ticket, unsigned });
      } catch (err) {
        buildFailures += 1;
        state[idx] = { ...leg, phase: "error", error: describeBundleError(err, "build") };
      }
    }),
  );
  builtEntries.sort((a, b) => a.idx - b.idx);

  if (builtEntries.length === 0 || buildFailures > 0) {
    emit();
    return {
      ok: false,
      submittedCount: 0,
      failedCount: buildFailures || quotedIndices.length,
      summaryError:
        buildFailures > 0
          ? "One or more legs failed pre-flight simulation. Nothing was signed."
          : "Could not build bundle transactions.",
    };
  }

  for (const entry of builtEntries) {
    const cur = state[entry.idx];
    if (cur !== undefined) {
      state[entry.idx] = { ...cur, phase: "signing", orderId: entry.ticket.orderId };
    }
  }
  emit();

  const items: SignTransactionItem[] = builtEntries.map((entry) => ({
    wire: entry.unsigned,
    expiresAt: entry.ticket.expiresAt,
  }));

  let signedList: readonly Uint8Array[];
  try {
    signedList = await signer.signAllTransactions(items);
    if (signedList.length !== builtEntries.length) {
      throw new WalletError("changed", "Wallet returned an unexpected number of transactions.");
    }
  } catch (err) {
    const msg = describeBundleError(err, "build");
    for (const entry of builtEntries) {
      const cur = state[entry.idx];
      if (cur !== undefined) state[entry.idx] = { ...cur, phase: "error", error: msg };
    }
    emit();
    return { ok: false, submittedCount: 0, failedCount: builtEntries.length, summaryError: msg };
  }

  let submittedCount = 0;
  let failedCount = 0;

  await Promise.all(
    builtEntries.map(async (entry, i) => {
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
    submittedCount,
    failedCount,
    summaryError:
      failedCount > 0
        ? `${submittedCount} of ${builtEntries.length} swaps submitted; ${failedCount} failed.`
        : null,
  };
}
