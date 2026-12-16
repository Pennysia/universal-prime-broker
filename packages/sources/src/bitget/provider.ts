/**
 * Bitget Wallet (Web3 Trading API, Instruction Mode, keyed): quotes come from
 * `POST /bgw-pro/swapx/pro/quote` (needs no wallet); build re-quotes the chosen market from
 * `POST /bgw-pro/swapx/pro/swap` for the real taker and returns one allowlisted swap
 * instruction (parse.ts). Every call signs the exact raw JSON body string with HMAC-SHA256
 * right before dispatch (`rawBody` in `providerCall`) and shares one pacing gate (`BITGET_PACE`).
 */
import type { Address } from "@solana/kit";
import { unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Timers } from "@upb/core/model/runtime";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  type PaceGate,
  type PaceLimits,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { bitgetEnvelopeFailure, bitgetHttpFailure } from "./errors";
import { bpsToPercentNumber, parseBitgetJson, parseBitgetQuote, parseBitgetSwap } from "./parse";
import {
  BITGET_BASE_URL,
  BITGET_CHAIN,
  BITGET_MAX_ACCOUNTS,
  BITGET_PACE,
  BITGET_QUOTE_PATH,
  BITGET_SWAP_PATH,
} from "./program";
import { type BitgetCredentials, bitgetAuthHeaders } from "./sign";

export interface BitgetOptions {
  readonly credentials: BitgetCredentials;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rules: readonly SwapProgramRule[];
  readonly baseUrl?: string;
  readonly pace?: PaceLimits;
}

interface BitgetPayload {
  readonly provider: "bitget";
  readonly request: QuoteRequest;
  readonly market: string;
}

function isPayload(value: unknown): value is BitgetPayload {
  const v = value as Partial<BitgetPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "bitget" &&
    v.request !== undefined &&
    typeof v.market === "string" &&
    v.market.length > 0
  );
}

function baseParams(request: QuoteRequest) {
  return {
    fromChain: BITGET_CHAIN,
    toChain: BITGET_CHAIN,
    fromContract: request.sell,
    toContract: request.buy,
    fromAmount: request.amount.toString(),
    amountUnit: "wei",
    // Explicit 0: omitting feeRate applies the channel's default fee.
    feeRate: 0,
    solTxVersion: "v0",
    solMaxAccounts: String(BITGET_MAX_ACCOUNTS),
  };
}

/** Exact compact JSON body for `POST /bgw-pro/swapx/pro/quote`. */
export function bitgetQuoteBody(request: QuoteRequest): string {
  return JSON.stringify(baseParams(request));
}

/** Exact compact JSON body for `POST /bgw-pro/swapx/pro/swap`. */
export function bitgetSwapBody(
  request: QuoteRequest,
  taker: Address,
  market: string,
  slippage: number,
): string {
  return JSON.stringify({
    ...baseParams(request),
    fromAddress: taker,
    toAddress: taker,
    market,
    slippage,
    requestMod: "simple",
  });
}

export function createBitgetProvider(options: BitgetOptions): Provider {
  const base = options.baseUrl ?? BITGET_BASE_URL;
  const gate: PaceGate = createPaceGate(options.pace ?? BITGET_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  async function signedPost(
    path: string,
    rawBody: string,
    ctx: ProviderContext,
    maxWaitMs: number,
    refusedEvent: "quote.refused" | "order.refused",
  ): Promise<Extract<HttpAnswer, { ok: true }> | { ok: false; status: ProviderFailure }> {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const headers = bitgetAuthHeaders(options.credentials, {
      apiPath: path,
      body: rawBody,
      now: unixMs(ctx.clock.now()),
    });
    const answer = await providerCall(
      {
        provider: "bitget",
        endpoint: `POST ${path}`,
        url: new URL(path, base),
        method: "POST",
        rawBody,
        headers,
        parseJson: parseBitgetJson,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      const mapped = bitgetHttpFailure(answer, ctx.clock.now());
      if (mapped.rateLimited) gate.rateLimited(mapped.retryAfterMs);
      return { ok: false, status: mapped.status };
    }
    const envError = bitgetEnvelopeFailure(answer.json);
    if (envError !== null) {
      ctx.log.warn(refusedEvent, { provider: "bitget", reason: envError.reason });
      return { ok: false, status: envError.status };
    }
    return answer;
  }

  return {
    id: "bitget",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      if (bpsToPercentNumber(request.slippageBps) === null) {
        return { ok: false, status: "invalid_response" };
      }
      const answer = await signedPost(
        BITGET_QUOTE_PATH,
        bitgetQuoteBody(request),
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote.refused",
      );
      if (!answer.ok) return answer;
      const parsed = parseBitgetQuote(answer.json, request);
      if (!parsed.ok) {
        ctx.log.warn("quote.refused", { provider: "bitget", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const payload: BitgetPayload = {
        provider: "bitget",
        request,
        market: parsed.quote.market,
      };
      return {
        ok: true,
        quote: {
          provider: "bitget",
          out: parsed.quote.out,
          providerMin: parsed.quote.providerMin,
          route: parsed.quote.route,
          fees: [],
          providerImpactPct: parsed.quote.providerImpactPct,
          quotedAt: answer.startedAt,
          expiresAt: null,
          routeHash: parsed.quote.routeHash,
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { request, market } = quoted.payload;
      const slippage = bpsToPercentNumber(request.slippageBps);
      if (slippage === null) return { ok: false, status: "invalid_response" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };
      const answer = await signedPost(
        BITGET_SWAP_PATH,
        bitgetSwapBody(request, accounts.taker, market, slippage),
        ctx,
        BUILD_MAX_WAIT_MS,
        "order.refused",
      );
      if (!answer.ok) return answer;
      const parsed = parseBitgetSwap(answer.json, request, accounts, market);
      if (!parsed.ok) {
        ctx.log.warn("order.refused", { provider: "bitget", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      return {
        ok: true,
        parts: {
          swap: parsed.build.swap,
          lookupTables: parsed.build.lookupTables,
          quotedOut: parsed.build.out,
          providerMin: parsed.build.providerMin,
          cuHint: parsed.build.cuHint,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
