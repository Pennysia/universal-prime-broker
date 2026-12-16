/**
 * Sunrise swap provider for Solana (sunrise/NOTES.md):
 * - `quote()` calls `POST /v1/quotes` without a wallet (indicative quotes), picking the best
 *   reviewed atomic route (`jupiter`, `titan`, `dflow`) and refusing non-atomic routes (`rfq-fill`).
 * - `build()` re-calls `POST /v1/quotes` with `fromAddress: taker, toAddress: taker`, enforces
 *   the shown slippage floor, decomposes the v0 `unsignedTransaction` (`extractSunriseSwap`), and
 *   refuses v1/legacy transactions, foreign signers, fee transfers, or delegates.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { asRecord } from "../instruction";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { parseSunriseQuotes, type SunriseQuote } from "./parse";
import { extractSunriseSwap, SUNRISE_BASE_URL, SUNRISE_NATIVE_SOL, SUNRISE_PACE } from "./program";

const SUNRISE_ID = "sunrise" as ProviderId; // Wired into ProviderId union by lead

export interface SunriseOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rpc: Pick<Rpc, "getMultipleAccounts">;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface SunrisePayload {
  provider: "sunrise";
  request: QuoteRequest;
  shownOut: Raw;
}

function isPayload(value: unknown): value is SunrisePayload {
  const v = value as Partial<SunrisePayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "sunrise" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

export function sunriseToken(mint: Mint): string {
  return mint === WSOL_MINT ? SUNRISE_NATIVE_SOL : mint;
}

export function sunriseQuoteBody(
  request: QuoteRequest,
  taker: Address | null,
): Record<string, string> {
  return {
    fromToken: sunriseToken(request.sell),
    toToken: sunriseToken(request.buy),
    fromAmount: request.amount.toString(),
    ...(taker !== null ? { fromAddress: taker, toAddress: taker } : {}),
  };
}

export function sunriseFailure(answer: FailedAnswer): ProviderFailure {
  const body = asRecord(answer.body);
  const err = asRecord(body?.["error"]);
  const code = typeof err?.["code"] === "string" ? err["code"] : undefined;
  if (answer.httpStatus === 403 && code === "trading_halted") return "no_route";
  if (answer.httpStatus === 400 && (code === "token_not_supported" || code === "invalid_token")) {
    return "no_route";
  }
  return answer.status;
}

export function sunriseQuotesUrl(base: string): URL {
  const trimmed = base.replace(/\/+$/, "");
  return new URL(`${trimmed}/v1/quotes`);
}

export function createSunriseProvider(options: SunriseOptions): Provider {
  const base = options.baseUrl ?? SUNRISE_BASE_URL;
  const gate: PaceGate = createPaceGate(SUNRISE_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers = { authorization: `Bearer ${options.key.reveal()}` };

  async function fetchQuotes(
    request: QuoteRequest,
    taker: Address | null,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; quote: SunriseQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: SUNRISE_ID,
        endpoint: "POST /v1/quotes",
        url: sunriseQuotesUrl(base),
        method: "POST",
        headers,
        body: sunriseQuoteBody(request, taker),
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        gate.rateLimited(
          answer.retryAfterMs !== null ? Math.min(answer.retryAfterMs, MAX_BACKOFF_MS) : null,
        );
      }
      return { ok: false, status: sunriseFailure(answer) };
    }
    const parsed = parseSunriseQuotes(answer.json, request, ctx.clock.now());
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: SUNRISE_ID, reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: SUNRISE_ID,
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const result = await fetchQuotes(request, null, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!result.ok) return result;
      const { quote, startedAt } = result;
      const payload: SunrisePayload = { provider: "sunrise", request, shownOut: quote.out };
      return {
        ok: true,
        quote: {
          provider: SUNRISE_ID,
          out: quote.out,
          providerMin: quote.providerMin,
          route: quote.route,
          fees: [],
          providerImpactPct: null,
          quotedAt: startedAt,
          expiresAt: quote.expiresAt,
          routeHash: quote.routeHash,
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { request, shownOut } = quoted.payload;
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fresh = await fetchQuotes(request, accounts.taker, ctx, BUILD_MAX_WAIT_MS, "build");
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: SUNRISE_ID, reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      if (quote.unsignedTransaction === null) {
        ctx.log.warn("order.refused", { provider: SUNRISE_ID, reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractSunriseSwap(
        quote.unsignedTransaction,
        quote.routerProgram,
        request,
        accounts,
        options.rpc,
      );
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: SUNRISE_ID, reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }
      return {
        ok: true,
        parts: {
          swap: extracted.extracted.swap,
          lookupTables: extracted.extracted.lookupTables,
          quotedOut: quote.out,
          providerMin: quote.providerMin,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
