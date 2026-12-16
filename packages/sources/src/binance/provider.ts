/**
 * Binance Wallet Web3 Trading API provider (keyed, Solana): quotes come from
 * `GET /build/api/v1/dex/aggregator/quote` (no wallet required); build re-quotes fresh for
 * a new `quoteId`, then calls `GET /build/api/v1/dex/aggregator/swap-instruction` for the real
 * taker, pins vendor and output against the fresh quote, and returns one allowlisted
 * `SwapWithPositiveSlippageV4` instruction. Every call is signed with `/build`-prefixed
 * HMAC-SHA256 right before dispatch and shares one pacing gate (`BINANCE_PACE`, 5 req/s).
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
import { binanceEnvelopeFailure, binanceHttpFailure } from "./errors";
import {
  bpsToPercent,
  parseBinanceJson,
  parseBinanceQuote,
  parseBinanceSwapInstruction,
} from "./parse";
import {
  BINANCE_BASE_URL,
  BINANCE_PACE,
  BINANCE_QUOTE_PATH,
  BINANCE_QUOTE_TTL_MS,
  BINANCE_SOLANA_CHAIN_ID,
  BINANCE_SWAP_INSTRUCTION_PATH,
} from "./program";
import { checkBinanceBuildPinning } from "./route";
import { type BinanceCredentials, binanceAuthHeaders } from "./sign";

export interface BinanceOptions {
  readonly credentials: BinanceCredentials;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rules: readonly SwapProgramRule[];
  readonly baseUrl?: string;
  readonly pace?: PaceLimits;
}

interface BinancePayload {
  readonly provider: "binance";
  readonly request: QuoteRequest;
}

function isPayload(value: unknown): value is BinancePayload {
  const v = value as Partial<BinancePayload> | null;
  return typeof v === "object" && v !== null && v.provider === "binance" && v.request !== undefined;
}

/** `GET /build/api/v1/dex/aggregator/quote` URL for a Solana exact-in quote. */
export function binanceQuoteUrl(base: string, request: QuoteRequest): URL {
  const url = new URL(BINANCE_QUOTE_PATH, base);
  url.search = new URLSearchParams({
    binanceChainId: BINANCE_SOLANA_CHAIN_ID,
    amount: request.amount.toString(),
    fromTokenAddress: request.sell,
    toTokenAddress: request.buy,
  }).toString();
  return url;
}

/** `GET /build/api/v1/dex/aggregator/swap-instruction` URL for a Solana exact-in build. */
export function binanceSwapInstructionUrl(
  base: string,
  request: QuoteRequest,
  taker: Address,
  slippagePercent: string,
  quoteId: string,
): URL {
  const url = new URL(BINANCE_SWAP_INSTRUCTION_PATH, base);
  url.search = new URLSearchParams({
    binanceChainId: BINANCE_SOLANA_CHAIN_ID,
    amount: request.amount.toString(),
    fromTokenAddress: request.sell,
    toTokenAddress: request.buy,
    userWalletAddress: taker,
    slippagePercent,
    quoteId,
  }).toString();
  return url;
}

export function createBinanceProvider(options: BinanceOptions): Provider {
  const base = options.baseUrl ?? BINANCE_BASE_URL;
  const gate: PaceGate = createPaceGate(options.pace ?? BINANCE_PACE, {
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
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const headers = binanceAuthHeaders(options.credentials, {
      method: "GET",
      pathWithQuery: `${url.pathname}${url.search}`,
      now: unixMs(ctx.clock.now()),
    });
    const answer = await providerCall(
      {
        provider: "binance",
        endpoint,
        url,
        method: "GET",
        headers,
        parseJson: parseBinanceJson,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      const mapped = binanceHttpFailure(answer, ctx.clock.now());
      if (mapped.rateLimited) gate.rateLimited(mapped.retryAfterMs);
      return { ok: false, status: mapped.status };
    }
    const envelopeError = binanceEnvelopeFailure(answer.json, answer.headers, ctx.clock.now());
    if (envelopeError !== null) {
      if (envelopeError.rateLimited) gate.rateLimited(envelopeError.retryAfterMs);
      ctx.log.warn(refusedEvent, { provider: "binance", reason: envelopeError.reason });
      return { ok: false, status: envelopeError.status };
    }
    return answer;
  }

  return {
    id: "binance",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      if (bpsToPercent(request.slippageBps) === null) {
        return { ok: false, status: "invalid_response" };
      }
      const answer = await signedGet(
        `GET ${BINANCE_QUOTE_PATH}`,
        binanceQuoteUrl(base, request),
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote.refused",
      );
      if (!answer.ok) return answer;
      const parsed = parseBinanceQuote(answer.json, request);
      if (!parsed.ok) {
        ctx.log.warn("quote.refused", { provider: "binance", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const payload: BinancePayload = { provider: "binance", request };
      return {
        ok: true,
        quote: {
          provider: "binance",
          out: parsed.quote.out,
          providerMin: parsed.quote.providerMin,
          route: parsed.quote.route,
          fees: [],
          providerImpactPct: parsed.quote.providerImpactPct,
          quotedAt: answer.startedAt,
          expiresAt: unixMs(answer.startedAt + BINANCE_QUOTE_TTL_MS),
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

      // Fresh re-quote for a live quoteId, vendorName, and output ceiling.
      const requoteAnswer = await signedGet(
        `GET ${BINANCE_QUOTE_PATH}`,
        binanceQuoteUrl(base, request),
        ctx,
        BUILD_MAX_WAIT_MS,
        "order.refused",
      );
      if (!requoteAnswer.ok) return requoteAnswer;
      const freshQuote = parseBinanceQuote(requoteAnswer.json, request);
      if (!freshQuote.ok) {
        ctx.log.warn("order.refused", { provider: "binance", reason: freshQuote.reason });
        return { ok: false, status: freshQuote.status };
      }

      const swapAnswer = await signedGet(
        `GET ${BINANCE_SWAP_INSTRUCTION_PATH}`,
        binanceSwapInstructionUrl(
          base,
          request,
          accounts.taker,
          slippagePercent,
          freshQuote.quote.quoteId,
        ),
        ctx,
        BUILD_MAX_WAIT_MS,
        "order.refused",
      );
      if (!swapAnswer.ok) return swapAnswer;
      const parsed = parseBinanceSwapInstruction(swapAnswer.json, request, accounts);
      if (!parsed.ok) {
        ctx.log.warn("order.refused", { provider: "binance", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      const pinError = checkBinanceBuildPinning(freshQuote.quote, parsed.build);
      if (pinError !== null) {
        ctx.log.warn("order.refused", { provider: "binance", reason: pinError });
        return { ok: false, status: "invalid_response" };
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
