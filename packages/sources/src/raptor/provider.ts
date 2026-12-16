/**
 * Raptor (Solana Tracker, keyless): quotes from `GET /quote`, which needs no wallet; build
 * sends the server-kept quote back unchanged to `POST /swap-instructions` for the real taker
 * and keeps the one swap instruction (instructions.ts). Raptor's plan "expires after a few
 * seconds": when it is gone (422 plain text, or 500 "plan expired") build re-quotes once and
 * uses the fresh quote, which the orders lane then holds to the reviewed floor.
 */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Timers } from "@upb/core/model/runtime";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { asRecord } from "../instruction";
import { BUILD_MAX_WAIT_MS, createPaceGate, QUOTE_MAX_WAIT_MS, RAPTOR_PACE } from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { parseRaptorInstructions, raptorInstructionsBody } from "./instructions";
import { RAPTOR_BASE_URL } from "./program";
import { parseRaptorQuote, type RaptorQuote, raptorQuoteUrl } from "./quote";

export interface RaptorOptions {
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface RaptorPayload {
  provider: "raptor";
  request: QuoteRequest;
  quote: RaptorQuote;
}

function isPayload(value: unknown): value is RaptorPayload {
  const v = value as Partial<RaptorPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "raptor" && v.quote !== undefined;
}

type Failed = Extract<HttpAnswer, { ok: false }>;

function errorText(answer: Failed): string {
  const error = asRecord(answer.body)?.["error"];
  return typeof error === "string" ? error : "";
}

/** 422 JSON "No ... route found" is no route; anything else keeps the default mapping. */
export function raptorFailure(answer: Failed): ProviderFailure {
  if (answer.httpStatus === 422 && /route/i.test(errorText(answer))) return "no_route";
  return answer.status;
}

/** The kept quote is gone: 422 plain text (quote expired or modified) or 500 "plan expired". */
export function quoteGone(answer: Failed): boolean {
  if (answer.httpStatus === 422) return answer.body === null;
  return answer.httpStatus === 500 && /expired/i.test(errorText(answer));
}

export function createRaptorProvider(options: RaptorOptions): Provider {
  const base = options.baseUrl ?? RAPTOR_BASE_URL;
  const gate = createPaceGate(RAPTOR_PACE, { clock: options.clock, timers: options.timers });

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

  async function fetchQuote(
    request: QuoteRequest,
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<
    { ok: true; quote: RaptorQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const answer = await paced(ctx, maxWaitMs, {
      provider: "raptor",
      endpoint: "GET /quote",
      url: raptorQuoteUrl(base, request),
      method: "GET",
    });
    if (typeof answer === "string") return { ok: false, status: answer };
    if (!answer.ok) return { ok: false, status: raptorFailure(answer) };
    const parsed = parseRaptorQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "raptor", reason: parsed.reason });
      return parsed;
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "raptor",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const result = await fetchQuote(request, ctx, QUOTE_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { quote } = result;
      const payload: RaptorPayload = { provider: "raptor", request, quote };
      return {
        ok: true,
        quote: {
          provider: "raptor",
          out: quote.out,
          providerMin: quote.providerMin,
          route: quote.route,
          fees: [],
          providerImpactPct: quote.providerImpactPct,
          quotedAt: result.startedAt,
          expiresAt: null,
          routeHash: quote.routeHash,
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { request } = quoted.payload;
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };
      let kept = quoted.payload.quote;
      for (let attempt = 0; ; attempt++) {
        const answer = await paced(ctx, BUILD_MAX_WAIT_MS, {
          provider: "raptor",
          endpoint: "POST /swap-instructions",
          url: new URL("/swap-instructions", base),
          method: "POST",
          body: raptorInstructionsBody(accounts.taker, kept.quoteResponse),
        });
        if (typeof answer === "string") return { ok: false, status: answer };
        if (!answer.ok) {
          if (attempt > 0 || !quoteGone(answer))
            return { ok: false, status: raptorFailure(answer) };
          const fresh = await fetchQuote(request, ctx, BUILD_MAX_WAIT_MS);
          if (!fresh.ok) return fresh;
          kept = fresh.quote;
          continue;
        }
        const parsed = parseRaptorInstructions(answer.json, request, accounts, kept);
        if (!parsed.ok) {
          ctx.log.warn("order.refused", { provider: "raptor", reason: parsed.reason });
          return { ok: false, status: parsed.status };
        }
        return {
          ok: true,
          parts: {
            ...parsed.parts,
            // Raptor's compute limit is a ceiling, not a measurement: the composer sets its own.
            cuHint: null,
            sourceAccount: accounts.source,
            destinationAccount: accounts.destination,
          },
        };
      }
    },
  };
}
