/**
 * JupiterZ RFQ provider (jupiterz/NOTES.md):
 * - `quote()` requests an indicative firm-priced order (`GET /swap/v2/jupiterz/order` without
 *   `taker`), paced via `createPaceGate` and called through `providerCall`.
 * - `build()` re-requests `/order` with the real `taker`, enforces the shown slippage floor,
 *   extracts the single `fill` instruction from the v0 transaction (`extractJupiterzFill`),
 *   and refuses foreign signers, sponsors, fee transfers, or delegates.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { type JupiterzOrder, parseJupiterzOrder } from "./parse";
import {
  extractJupiterzFill,
  JUPITERZ_BASE_URL,
  JUPITERZ_MIN_VALIDITY_SEC,
  JUPITERZ_PACE,
} from "./program";

const JUPITERZ_ID = "jupiterz" as ProviderId; // Wired into ProviderId union by lead

export interface JupiterzOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rpc: Pick<Rpc, "getMultipleAccounts">;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface JupiterzPayload {
  provider: "jupiterz";
  request: QuoteRequest;
  shownOut: Raw;
}

function isPayload(value: unknown): value is JupiterzPayload {
  const v = value as Partial<JupiterzPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "jupiterz" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

export function jupiterzFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function jupiterzBackOffMs(answer: FailedAnswer, now: number): number | null {
  if (answer.httpStatus !== 429) return null;
  if (answer.retryAfterMs !== null) return Math.min(answer.retryAfterMs, MAX_BACKOFF_MS);
  const reset = answer.headers?.get("x-ratelimit-reset") ?? null;
  if (reset === null || !/^\d{1,12}$/.test(reset.trim())) return null;
  const ms = Number.parseInt(reset, 10) * 1_000 - now;
  return ms > 0 ? Math.min(ms, MAX_BACKOFF_MS) : null;
}

export function jupiterzOrderUrl(base: string, request: QuoteRequest, taker: Address | null): URL {
  const trimmed = base.replace(/\/+$/, "");
  const url = new URL(`${trimmed}/order`);
  const params = new URLSearchParams({
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    swapMode: "ExactIn",
  });
  if (taker !== null) params.set("taker", taker);
  url.search = params.toString();
  return url;
}

export function createJupiterzProvider(options: JupiterzOptions): Provider {
  const base = options.baseUrl ?? JUPITERZ_BASE_URL;
  const gate: PaceGate = createPaceGate(JUPITERZ_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers = { "x-api-key": options.key.reveal() };

  async function fetchOrder(
    request: QuoteRequest,
    taker: Address | null,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; order: JupiterzOrder; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: JUPITERZ_ID,
        endpoint: "GET /swap/v2/jupiterz/order",
        url: jupiterzOrderUrl(base, request, taker),
        method: "GET",
        headers,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        gate.rateLimited(jupiterzBackOffMs(answer, ctx.clock.now()));
      }
      return { ok: false, status: jupiterzFailure(answer) };
    }
    const parsed = parseJupiterzOrder(answer.json, request, ctx.clock.now());
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: JUPITERZ_ID, reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, order: parsed.order, startedAt: answer.startedAt };
  }

  return {
    id: JUPITERZ_ID,
    kind: "rfq",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const result = await fetchOrder(request, null, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!result.ok) return result;
      const { order, startedAt } = result;
      const payload: JupiterzPayload = { provider: "jupiterz", request, shownOut: order.out };
      return {
        ok: true,
        quote: {
          provider: JUPITERZ_ID,
          out: order.out,
          providerMin: order.providerMin,
          route: order.route,
          fees: [],
          providerImpactPct: null,
          quotedAt: startedAt,
          expiresAt: order.expiresAt,
          routeHash: order.routeHash,
          payload,
        },
      };
    },
    async build(quote, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quote.payload)) return { ok: false, status: "invalid_response" };
      const { request, shownOut } = quote.payload;
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fresh = await fetchOrder(request, accounts.taker, ctx, BUILD_MAX_WAIT_MS, "build");
      if (!fresh.ok) return fresh;
      const { order } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (order.out < floor) {
        ctx.log.warn("order.refused", { provider: JUPITERZ_ID, reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      const nowMs = ctx.clock.now();
      if (order.transaction === null || order.expiresAt === null) {
        ctx.log.warn("order.refused", {
          provider: JUPITERZ_ID,
          reason: order.error ?? "missing_transaction",
        });
        return { ok: false, status: "no_route" };
      }
      if (order.expiresAt - nowMs <= JUPITERZ_MIN_VALIDITY_SEC * 1_000) {
        ctx.log.warn("order.refused", { provider: JUPITERZ_ID, reason: "expiring_soon" });
        return { ok: false, status: "no_route" };
      }
      const extracted = await extractJupiterzFill(
        order.transaction,
        {
          request,
          accounts,
          expectedOut: order.out,
          nowSec: Math.floor(nowMs / 1_000),
        },
        options.rpc,
      );
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: JUPITERZ_ID, reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }
      return {
        ok: true,
        parts: {
          swap: extracted.extracted.swap,
          lookupTables: extracted.extracted.lookupTables,
          quotedOut: extracted.extracted.outputAmount,
          providerMin: extracted.extracted.outputAmount,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
