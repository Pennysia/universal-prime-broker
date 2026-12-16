/**
 * Raydium Trade API (keyless): quotes from `GET /compute/swap-base-in`, which needs no wallet;
 * build sends the server-kept compute back unchanged to `POST /transaction/swap-base-in` for
 * the real taker, with our input and output accounts, and takes the one transaction apart
 * (decompose.ts), resolving its lookup tables through our RPC. Raydium states the compute is
 * stable for about 30 s; the quote cache holds offers for 10 s, so the kept compute is used
 * as is. Calls go through one pacing gate (1 req/s, under both published limits).
 */
import type { Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { BUILD_MAX_WAIT_MS, createPaceGate, QUOTE_MAX_WAIT_MS, RAYDIUM_PACE } from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { parseRaydiumCompute, type RaydiumCompute, raydiumComputeUrl } from "./compute";
import { decomposeRaydium, raydiumTransactionBody } from "./decompose";
import { RAYDIUM_BASE_URL } from "./program";

export interface RaydiumOptions {
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  /** Lookup tables of Raydium's transaction are read from the chain, never taken from it. */
  rpc: Pick<Rpc, "getMultipleAccounts">;
  baseUrl?: string;
}

interface RaydiumPayload {
  provider: "raydium";
  request: QuoteRequest;
  compute: RaydiumCompute;
}

function isPayload(value: unknown): value is RaydiumPayload {
  const v = value as Partial<RaydiumPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "raydium" && v.compute !== undefined;
}

export function createRaydiumProvider(options: RaydiumOptions): Provider {
  const base = options.baseUrl ?? RAYDIUM_BASE_URL;
  const gate = createPaceGate(RAYDIUM_PACE, { clock: options.clock, timers: options.timers });

  async function paced(
    ctx: ProviderContext,
    maxWaitMs: number,
    call: Parameters<typeof providerCall>[0],
  ): Promise<HttpAnswer | ProviderFailure> {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return outcome === "aborted" ? "timeout" : outcome;
    const answer = await providerCall(call, { ...ctx, timers: options.timers });
    if (!answer.ok && answer.httpStatus === 429) gate.rateLimited(answer.retryAfterMs);
    return answer;
  }

  return {
    id: "raydium",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const answer = await paced(ctx, QUOTE_MAX_WAIT_MS, {
        provider: "raydium",
        endpoint: "GET /compute/swap-base-in",
        url: raydiumComputeUrl(base, request),
        method: "GET",
      });
      if (typeof answer === "string") return { ok: false, status: answer };
      if (!answer.ok) return { ok: false, status: answer.status };
      const parsed = parseRaydiumCompute(answer.json, request);
      if (!parsed.ok) {
        ctx.log.warn("quote.refused", { provider: "raydium", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const { compute } = parsed;
      const payload: RaydiumPayload = { provider: "raydium", request, compute };
      return {
        ok: true,
        quote: {
          provider: "raydium",
          out: compute.out,
          providerMin: compute.providerMin,
          route: compute.route,
          fees: [],
          providerImpactPct: compute.providerImpactPct,
          quotedAt: answer.startedAt,
          expiresAt: null,
          routeHash: compute.routeHash,
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { request, compute } = quoted.payload;
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };
      const answer = await paced(ctx, BUILD_MAX_WAIT_MS, {
        provider: "raydium",
        endpoint: "POST /transaction/swap-base-in",
        url: new URL("/transaction/swap-base-in", base),
        method: "POST",
        body: raydiumTransactionBody(
          accounts.taker,
          accounts,
          compute.envelope,
          request.sell === WSOL_MINT,
        ),
      });
      if (typeof answer === "string") return { ok: false, status: answer };
      if (!answer.ok) return { ok: false, status: answer.status };
      const parsed = await decomposeRaydium(answer.json, request, accounts, compute, options.rpc);
      if (!parsed.ok) {
        ctx.log.warn("order.refused", { provider: "raydium", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      return {
        ok: true,
        parts: {
          ...parsed.parts,
          // Raydium's compute limit is its own estimate; the composer sets the limit.
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
