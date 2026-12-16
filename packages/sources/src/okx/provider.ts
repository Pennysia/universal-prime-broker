/**
 * OKX DEX (Onchain OS Classic Swap v6, keyed): quotes come from `GET /api/v6/dex/aggregator/quote`
 * (no wallet required); build re-quotes from `GET /api/v6/dex/aggregator/swap-instruction` for
 * the real taker and returns one allowlisted swap instruction (parse.ts). Every call is signed
 * with HMAC-SHA256 right before dispatch and shares one pacing gate (`OKX_PACE`, 1 req/s).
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
import { okxEnvelopeFailure, okxHttpFailure } from "./errors";
import { bpsToPercent, parseOkxQuote, parseOkxSwapInstruction } from "./parse";
import {
  OKX_BASE_URL,
  OKX_MAX_ACCOUNTS,
  OKX_PACE,
  OKX_QUOTE_PATH,
  OKX_SOLANA_CHAIN_INDEX,
  OKX_SWAP_INSTRUCTION_PATH,
} from "./program";
import { type OkxCredentials, okxAuthHeaders } from "./sign";

export interface OkxOptions {
  readonly credentials: OkxCredentials;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rules: readonly SwapProgramRule[];
  readonly baseUrl?: string;
  readonly pace?: PaceLimits;
}

interface OkxPayload {
  readonly provider: "okx";
  readonly request: QuoteRequest;
}

function isPayload(value: unknown): value is OkxPayload {
  const v = value as Partial<OkxPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "okx" && v.request !== undefined;
}

/** `GET /api/v6/dex/aggregator/quote` URL for a Solana exact-in quote. */
export function okxQuoteUrl(base: string, request: QuoteRequest): URL {
  const url = new URL(OKX_QUOTE_PATH, base);
  url.search = new URLSearchParams({
    chainIndex: OKX_SOLANA_CHAIN_INDEX,
    amount: request.amount.toString(),
    fromTokenAddress: request.sell,
    toTokenAddress: request.buy,
    swapMode: "exactIn",
  }).toString();
  return url;
}

/** `GET /api/v6/dex/aggregator/swap-instruction` URL for a Solana exact-in build. */
export function okxSwapInstructionUrl(
  base: string,
  request: QuoteRequest,
  taker: Address,
  slippagePercent: string,
): URL {
  const url = new URL(OKX_SWAP_INSTRUCTION_PATH, base);
  url.search = new URLSearchParams({
    chainIndex: OKX_SOLANA_CHAIN_INDEX,
    amount: request.amount.toString(),
    fromTokenAddress: request.sell,
    toTokenAddress: request.buy,
    userWalletAddress: taker,
    slippagePercent,
    swapMode: "exactIn",
    maxAccounts: String(OKX_MAX_ACCOUNTS),
  }).toString();
  return url;
}

export function createOkxProvider(options: OkxOptions): Provider {
  const base = options.baseUrl ?? OKX_BASE_URL;
  const gate: PaceGate = createPaceGate(options.pace ?? OKX_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  async function signedGet(
    endpoint: string,
    url: URL,
    ctx: ProviderContext,
    maxWaitMs: number,
    refusedEvent: "quote.refused" | "order.refused",
  ): Promise<Extract<HttpAnswer, { ok: true }> | { ok: false; status: ProviderFailure }> {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const headers = okxAuthHeaders(options.credentials, {
      method: "GET",
      pathWithQuery: `${url.pathname}${url.search}`,
      now: unixMs(ctx.clock.now()),
    });
    const answer = await providerCall(
      { provider: "okx", endpoint, url, method: "GET", headers },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      const mapped = okxHttpFailure(answer, ctx.clock.now());
      if (mapped.rateLimited) gate.rateLimited(mapped.retryAfterMs);
      return { ok: false, status: mapped.status };
    }
    const envelopeError = okxEnvelopeFailure(answer.json, answer.headers, ctx.clock.now());
    if (envelopeError !== null) {
      if (envelopeError.rateLimited) gate.rateLimited(envelopeError.retryAfterMs);
      ctx.log.warn(refusedEvent, { provider: "okx", reason: envelopeError.reason });
      return { ok: false, status: envelopeError.status };
    }
    return answer;
  }

  return {
    id: "okx",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      if (bpsToPercent(request.slippageBps) === null) {
        return { ok: false, status: "invalid_response" };
      }
      const answer = await signedGet(
        `GET ${OKX_QUOTE_PATH}`,
        okxQuoteUrl(base, request),
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote.refused",
      );
      if (!answer.ok) return answer;
      const parsed = parseOkxQuote(answer.json, request);
      if (!parsed.ok) {
        ctx.log.warn("quote.refused", { provider: "okx", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const payload: OkxPayload = { provider: "okx", request };
      return {
        ok: true,
        quote: {
          provider: "okx",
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
      const { request } = quoted.payload;
      const slippagePercent = bpsToPercent(request.slippageBps);
      if (slippagePercent === null) return { ok: false, status: "invalid_response" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };
      const answer = await signedGet(
        `GET ${OKX_SWAP_INSTRUCTION_PATH}`,
        okxSwapInstructionUrl(base, request, accounts.taker, slippagePercent),
        ctx,
        BUILD_MAX_WAIT_MS,
        "order.refused",
      );
      if (!answer.ok) return answer;
      const parsed = parseOkxSwapInstruction(answer.json, request, accounts);
      if (!parsed.ok) {
        ctx.log.warn("order.refused", { provider: "okx", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      return {
        ok: true,
        parts: {
          swap: parsed.build.swap,
          lookupTables: parsed.build.lookupTables,
          quotedOut: parsed.build.out,
          providerMin: parsed.build.providerMin,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
