/**
 * LiquidMesh aggregator provider (Solana, keyed, wallet required):
 * - Terms and Security Engine require the real end-user wallet (`needsWallet: true`): quoting
 *   without a taker returns `needs_wallet` immediately without using any stand-in or network call.
 * - Quotes via `GET /v1/sol/quote` with `userAddress = taker` and Ed25519 JWT auth.
 * - Build re-quotes fresh `GET /v1/sol/quote` for the real taker, sends the sanitized `swapInfo`
 *   to `POST /v1/sol/swap` (`disableSimulate: true`, no commission/posSlippage/tips), unpacks
 *   the v0 or V1 transaction (resolving v0 ALTs via read-only RPC), and returns one allowlisted
 *   router swap instruction.
 * - All calls share one `PaceGate` (`LIQUIDMESH_PACE`, 1 req/s).
 */
import type { KeyObject } from "node:crypto";
import { MAX_SLIPPAGE_BPS, type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { parseJsonExact } from "@upb/solana/json";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts, tokenProgramOf } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  type PaceGate,
  type PaceLimits,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { liquidMeshEnvelopeFailure, liquidMeshHttpFailure } from "./errors";
import { decomposeLiquidMeshSwap, type LiquidMeshSwapInfo, parseLiquidMeshQuote } from "./parse";
import {
  LIQUIDMESH_BASE_URL,
  LIQUIDMESH_PACE,
  LIQUIDMESH_QUOTE_PATH,
  LIQUIDMESH_SWAP_PATH,
} from "./program";
import { liquidMeshAuthHeaders, parseEd25519PrivateKey } from "./sign";

export interface LiquidMeshOptions {
  readonly key: Secret;
  readonly secret: Secret;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules: readonly SwapProgramRule[];
  readonly baseUrl?: string;
  readonly pace?: PaceLimits;
}

interface LiquidMeshPayload {
  readonly provider: "liquidmesh";
  readonly request: QuoteRequest;
}

function isPayload(value: unknown): value is LiquidMeshPayload {
  const v = value as Partial<LiquidMeshPayload> | null;
  return (
    typeof v === "object" && v !== null && v.provider === "liquidmesh" && v.request !== undefined
  );
}

function validRequest(request: QuoteRequest): boolean {
  return (
    request.sell !== request.buy &&
    request.amount > 0n &&
    Number.isInteger(request.slippageBps) &&
    request.slippageBps >= 0 &&
    request.slippageBps <= MAX_SLIPPAGE_BPS &&
    tokenProgramOf(request.sell) !== null &&
    tokenProgramOf(request.buy) !== null
  );
}

/** Canonical `GET /v1/sol/quote` URL with the real end-user wallet as `userAddress`. */
export function liquidMeshQuoteUrl(base: string, request: QuoteRequest, taker: Wallet): URL {
  const url = new URL(LIQUIDMESH_QUOTE_PATH, base);
  url.search = new URLSearchParams({
    inputToken: request.sell,
    outputToken: request.buy,
    amount: request.amount.toString(),
    userAddress: taker,
  }).toString();
  return url;
}

/** Compact JSON body for `POST /v1/sol/swap`: no commission, no posSlippage, no Jito tips. */
export function liquidMeshSwapBody(
  taker: Wallet,
  slippageBps: number,
  swapInfo: LiquidMeshSwapInfo,
): string {
  return JSON.stringify({
    userAddress: taker,
    slippageBps,
    swapInfo,
    disableSimulate: true,
  });
}

type SignedCallResult =
  | { ok: true; json: unknown; startedAt: UnixMs }
  | { ok: false; status: ProviderFailure };

export function createLiquidMeshProvider(options: LiquidMeshOptions): Provider {
  const base = options.baseUrl ?? LIQUIDMESH_BASE_URL;
  const gate: PaceGate = createPaceGate(options.pace ?? LIQUIDMESH_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const signingKey: KeyObject | null = parseEd25519PrivateKey(options.secret.reveal());

  async function signedCall(
    input: {
      endpoint: string;
      url: URL;
      method: "GET" | "POST";
      rawBody?: string;
      maxWaitMs: number;
      refusedEvent: "quote.refused" | "order.refused";
    },
    ctx: ProviderContext,
  ): Promise<SignedCallResult> {
    if (signingKey === null) {
      ctx.log.warn(input.refusedEvent, { provider: "liquidmesh", reason: "invalid_private_key" });
      return { ok: false, status: "unavailable" };
    }
    const outcome = await gate.acquire(ctx.signal, input.maxWaitMs);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const nowMs = unixMs(ctx.clock.now());
    const body = input.rawBody ?? "";
    const headers = liquidMeshAuthHeaders({
      key: options.key,
      signingKey,
      method: input.method,
      pathWithQuery: `${input.url.pathname}${input.url.search}`,
      body,
      nowMs,
    });
    const answer: HttpAnswer = await providerCall(
      {
        provider: "liquidmesh",
        endpoint: input.endpoint,
        url: input.url,
        method: input.method,
        ...(input.method === "POST" ? { rawBody: body } : {}),
        headers,
        parseJson: parseJsonExact,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      const mapped = liquidMeshHttpFailure(answer, ctx.clock.now());
      if (mapped.rateLimited) gate.rateLimited(mapped.retryAfterMs);
      ctx.log.warn(input.refusedEvent, { provider: "liquidmesh", reason: mapped.reason });
      return { ok: false, status: mapped.status };
    }
    const envErr = liquidMeshEnvelopeFailure(answer.json, answer.headers, ctx.clock.now());
    if (envErr !== null) {
      if (envErr.rateLimited) gate.rateLimited(envErr.retryAfterMs);
      ctx.log.warn(input.refusedEvent, { provider: "liquidmesh", reason: envErr.reason });
      return { ok: false, status: envErr.status };
    }
    return { ok: true, json: answer.json, startedAt: answer.startedAt };
  }

  return {
    id: "liquidmesh",
    kind: "aggregator",
    needsKey: true,
    needsWallet: true,
    rules: options.rules,

    async quote(request, ctx): Promise<QuoteResult> {
      // LiquidMesh requires the real end-user address; never quote with a stand-in.
      if (request.taker === null) return { ok: false, status: "needs_wallet" };
      if (!validRequest(request)) return { ok: false, status: "unavailable" };
      const call = await signedCall(
        {
          endpoint: "GET /v1/sol/quote",
          url: liquidMeshQuoteUrl(base, request, request.taker),
          method: "GET",
          maxWaitMs: QUOTE_MAX_WAIT_MS,
          refusedEvent: "quote.refused",
        },
        ctx,
      );
      if (!call.ok) return call;
      const parsed = parseLiquidMeshQuote(call.json, request);
      if (!parsed.ok) {
        ctx.log.warn("quote.refused", { provider: "liquidmesh", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const payload: LiquidMeshPayload = { provider: "liquidmesh", request };
      return {
        ok: true,
        quote: {
          provider: "liquidmesh",
          out: parsed.quote.out,
          providerMin: parsed.quote.providerMin,
          route: parsed.quote.route,
          fees: [],
          providerImpactPct: null,
          quotedAt: call.startedAt,
          expiresAt: null,
          routeHash: parsed.quote.routeHash,
          payload,
        },
      };
    },

    async build(quoted, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { request } = quoted.payload;
      if (!validRequest(request)) return { ok: false, status: "unavailable" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      // 1. Fresh re-quote for the real taker before calling POST /v1/sol/swap.
      const reQuoteCall = await signedCall(
        {
          endpoint: "GET /v1/sol/quote",
          url: liquidMeshQuoteUrl(base, request, taker),
          method: "GET",
          maxWaitMs: BUILD_MAX_WAIT_MS,
          refusedEvent: "order.refused",
        },
        ctx,
      );
      if (!reQuoteCall.ok) return reQuoteCall;
      const fresh = parseLiquidMeshQuote(reQuoteCall.json, request);
      if (!fresh.ok) {
        ctx.log.warn("order.refused", { provider: "liquidmesh", reason: fresh.reason });
        return { ok: false, status: fresh.status };
      }

      // 2. Build the swap transaction from the fresh sanitized swapInfo.
      const rawBody = liquidMeshSwapBody(taker, request.slippageBps, fresh.quote.swapInfo);
      const swapCall = await signedCall(
        {
          endpoint: "POST /v1/sol/swap",
          url: new URL(LIQUIDMESH_SWAP_PATH, base),
          method: "POST",
          rawBody,
          maxWaitMs: BUILD_MAX_WAIT_MS,
          refusedEvent: "order.refused",
        },
        ctx,
      );
      if (!swapCall.ok) return swapCall;
      const unpacked = await decomposeLiquidMeshSwap(
        swapCall.json,
        request,
        accounts,
        fresh.quote.out,
        options.rpc,
      );
      if (!unpacked.ok) {
        ctx.log.warn("order.refused", { provider: "liquidmesh", reason: unpacked.reason });
        return { ok: false, status: unpacked.status };
      }
      return {
        ok: true,
        parts: {
          ...unpacked.parts,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
