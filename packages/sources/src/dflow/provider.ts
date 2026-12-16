/**
 * DFlow Trading API provider (dflow/NOTES.md): quotes on `GET /quote` (no wallet needed), then
 * at build re-quotes on `GET /quote` and calls `POST /swap-instructions` with
 * `wrapAndUnwrapSol: false` and omitted `destinationTokenAccount` so DFlow routes between the
 * taker's ATAs (wSOL ATA for SOL) via a single `swap` or `swap2` instruction. Production host
 * `https://quote-api.dflow.net` only, authenticated with `x-api-key`.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { parseJsonExact } from "@upb/solana/json";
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
import { dflowBackOffMs, dflowFailure } from "./errors";
import { type DflowQuote, parseDflowQuote, parseDflowSwapInstructions } from "./parse";
import { DFLOW_BASE_URL, DFLOW_DEV_BASE_URL } from "./program";

/**
 * DFlow assigns per-key rate limits without a fixed public RPS ceiling (dflow/NOTES.md).
 * 5 req/s is our conservative client ceiling; a 429 without Retry-After backs off 10 s.
 * In `DFLOW_API_KEY=dev` mode we target DFlow's keyless dev host with a gentle 1.5 s pace.
 */
export const DFLOW_PACE: Readonly<PaceLimits> = { intervalMs: 200, backOffMs: 10_000 };
export const DFLOW_DEV_PACE: Readonly<PaceLimits> = { intervalMs: 1_500, backOffMs: 15_000 };

export interface DflowOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface DflowPayload {
  provider: "dflow";
  request: QuoteRequest;
  shownOut?: Raw;
}

function isPayload(value: unknown): value is DflowPayload {
  const v = value as Partial<DflowPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "dflow" && v.request !== undefined;
}

/** Auth header for DFlow production requests (`x-api-key`, dflow/NOTES.md); omitted in dev mode. */
export function dflowHeaders(key: Secret): Readonly<Record<string, string>> {
  return key.reveal() === "dev" ? {} : { "x-api-key": key.reveal() };
}

/** `GET /quote` URL for a request: exact amount, our slippageBps, v0 transaction envelope. */
export function dflowQuoteUrl(base: string, request: QuoteRequest): URL {
  const url = new URL("/quote", base);
  url.search = new URLSearchParams({
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    slippageBps: String(request.slippageBps),
    transactionVersion: "v0",
  }).toString();
  return url;
}

/** `POST /swap-instructions` body: no SOL wrap/unwrap, no fees, no sponsor, default user ATA. */
export function dflowSwapInstructionsBody(
  taker: Address,
  quoteResponse: Record<string, unknown>,
): Record<string, unknown> {
  return {
    userPublicKey: taker,
    quoteResponse,
    wrapAndUnwrapSol: false,
    transactionVersion: "v0",
    prioritizationFeeLamports: "disabled",
    dynamicComputeUnitLimit: false,
  };
}

function stringifySafe(body: Record<string, unknown>): string | null {
  try {
    return JSON.stringify(body);
  } catch {
    return null;
  }
}

export function createDflowProvider(options: DflowOptions): Provider {
  const isDev = options.key.reveal() === "dev";
  const base = options.baseUrl ?? (isDev ? DFLOW_DEV_BASE_URL : DFLOW_BASE_URL);
  const gate: PaceGate = createPaceGate(isDev ? DFLOW_DEV_PACE : DFLOW_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  async function pacedCall(
    ctx: ProviderContext,
    maxWaitMs: number,
    call: Parameters<typeof providerCall>[0],
  ): Promise<HttpAnswer | ProviderFailure> {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return outcome === "aborted" ? "timeout" : outcome;
    const answer = await providerCall(
      { ...call, headers: dflowHeaders(options.key), parseJson: parseJsonExact },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok && answer.httpStatus === 429) {
      gate.rateLimited(dflowBackOffMs(answer, ctx.clock.now()));
    }
    return answer;
  }

  async function fetchQuote(
    request: QuoteRequest,
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<
    { ok: true; quote: DflowQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const answer = await pacedCall(ctx, maxWaitMs, {
      provider: "dflow",
      endpoint: "GET /quote",
      url: dflowQuoteUrl(base, request),
      method: "GET",
    });
    if (typeof answer === "string") return { ok: false, status: answer };
    if (!answer.ok) return { ok: false, status: dflowFailure(answer) };
    const parsed = parseDflowQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "dflow", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "dflow",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const result = await fetchQuote(request, ctx, QUOTE_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { quote } = result;
      const payload: DflowPayload = { provider: "dflow", request, shownOut: quote.out };
      return {
        ok: true,
        quote: {
          provider: "dflow",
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
      const { request, shownOut } = quoted.payload;
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fresh = await fetchQuote(request, ctx, BUILD_MAX_WAIT_MS);
      if (!fresh.ok) return fresh;
      let providerMin = fresh.quote.providerMin;
      if (shownOut !== undefined) {
        const floor = floorAfterSlippage(shownOut, request.slippageBps);
        if (fresh.quote.out < floor) {
          ctx.log.warn("order.refused", { provider: "dflow", reason: "worse_than_shown" });
          return { ok: false, status: "no_route" };
        }
        if (providerMin < floor) providerMin = floor;
      }
      const rawBody = stringifySafe(
        dflowSwapInstructionsBody(accounts.taker, fresh.quote.quoteResponse),
      );
      if (rawBody === null) return { ok: false, status: "invalid_response" };

      const answer = await pacedCall(ctx, BUILD_MAX_WAIT_MS, {
        provider: "dflow",
        endpoint: "POST /swap-instructions",
        url: new URL("/swap-instructions", base),
        method: "POST",
        rawBody,
      });
      if (typeof answer === "string") return { ok: false, status: answer };
      if (!answer.ok) return { ok: false, status: dflowFailure(answer) };

      const parsed = parseDflowSwapInstructions(answer.json, request, accounts, fresh.quote);
      if (!parsed.ok) {
        ctx.log.warn("order.refused", { provider: "dflow", reason: parsed.reason });
        return { ok: false, status: parsed.status };
      }
      return {
        ok: true,
        parts: {
          swap: parsed.instructions.swap,
          lookupTables: parsed.instructions.lookupTables,
          quotedOut: fresh.quote.out,
          providerMin,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
