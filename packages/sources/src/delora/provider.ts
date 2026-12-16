/**
 * Delora Solana routing provider (delora/NOTES.md):
 * - Quotes via `GET /v1/quotes` (using a stand-in wallet when `taker === null`), restricted to
 *   reviewed atomic routers (`JUPITER`, `OKX`, `DFLOW`) and authenticated with `x-api-key` plus
 *   `integrator` (`DELORA_PROJECT_ID`).
 * - At `build()`, re-quotes for the real taker, enforces the shown slippage floor, decomposes
 *   the v0 transaction (`extractDeloraSwap`), and refuses fees, fee transfers, delegates, or
 *   foreign signers.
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
import { standInsFor } from "../standins/standins";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { type DeloraQuote, parseDeloraQuote } from "./parse";
import {
  DELORA_BASE_URL,
  DELORA_PACE,
  DELORA_ROUTERS,
  DELORA_SOLANA_CHAIN_ID,
  extractDeloraSwap,
} from "./program";

const DELORA_ID = "delora" as ProviderId; // Wired into ProviderId union by lead
const PROJECT_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface DeloraOptions {
  key: Secret;
  projectId: string;
  clock: Clock;
  timers: Timers | null;
  rpc: Pick<Rpc, "getMultipleAccounts">;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface DeloraPayload {
  provider: "delora";
  request: QuoteRequest;
  shownOut: Raw;
}

function isPayload(value: unknown): value is DeloraPayload {
  const v = value as Partial<DeloraPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "delora" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

export function deloraFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 422 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function deloraQuoteUrl(
  base: string,
  request: QuoteRequest,
  sender: Address,
  projectId: string,
): URL {
  const trimmed = base.replace(/\/+$/, "");
  const url = new URL(`${trimmed}/v1/quotes`);
  const params = new URLSearchParams({
    originChainId: String(DELORA_SOLANA_CHAIN_ID),
    destinationChainId: String(DELORA_SOLANA_CHAIN_ID),
    originCurrency: request.sell,
    destinationCurrency: request.buy,
    amount: request.amount.toString(),
    senderAddress: sender,
    receiverAddress: sender,
    slippage: (request.slippageBps / 10_000).toString(),
    includeExchanges: [...DELORA_ROUTERS.keys()].join(","),
    integrator: projectId,
  });
  url.search = params.toString();
  return url;
}

export function createDeloraProvider(options: DeloraOptions): Provider {
  const projectId = options.projectId.trim();
  if (!PROJECT_RE.test(projectId)) {
    throw new RangeError("delora: projectId must be 1..64 alphanumeric/._- characters");
  }
  const base = options.baseUrl ?? DELORA_BASE_URL;
  const gate: PaceGate = createPaceGate(DELORA_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers = { "x-api-key": options.key.reveal() };

  async function fetchQuote(
    request: QuoteRequest,
    sender: Address,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; quote: DeloraQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: DELORA_ID,
        endpoint: "GET /v1/quotes",
        url: deloraQuoteUrl(base, request, sender, projectId),
        method: "GET",
        headers,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        gate.rateLimited(
          answer.retryAfterMs !== null ? Math.min(answer.retryAfterMs, MAX_BACKOFF_MS) : null,
        );
      }
      return { ok: false, status: deloraFailure(answer) };
    }
    const parsed = parseDeloraQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: DELORA_ID, reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: DELORA_ID,
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const taker = request.taker ?? (standInsFor(request.sell)[0] as Wallet | undefined);
      if (taker === undefined) return { ok: false, status: "needs_wallet" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const result = await fetchQuote(request, accounts.taker, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!result.ok) return result;
      const { quote, startedAt } = result;
      const payload: DeloraPayload = { provider: "delora", request, shownOut: quote.out };
      return {
        ok: true,
        quote: {
          provider: DELORA_ID,
          out: quote.out,
          providerMin: quote.providerMin,
          route: quote.route,
          fees: [],
          providerImpactPct: null,
          quotedAt: startedAt,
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

      const fresh = await fetchQuote(request, accounts.taker, ctx, BUILD_MAX_WAIT_MS, "build");
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: DELORA_ID, reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      if (quote.transaction === null) {
        ctx.log.warn("order.refused", { provider: DELORA_ID, reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractDeloraSwap(
        quote.transaction,
        quote.routerProgram,
        request,
        accounts,
        options.rpc,
      );
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: DELORA_ID, reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }
      let providerMin = quote.providerMin;
      if (providerMin < floor) providerMin = floor;
      return {
        ok: true,
        parts: {
          swap: extracted.extracted.swap,
          lookupTables: extracted.extracted.lookupTables,
          quotedOut: quote.out,
          providerMin,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
