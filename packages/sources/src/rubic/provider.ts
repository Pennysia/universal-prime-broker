/**
 * Rubic Solana same-chain swap meta-aggregator (`POST https://api-v2.rubic.exchange/api/routes/*`,
 * rubic/NOTES.md):
 * - Keyless public API using `referrer: "pennysia"` and Pennysia's integrator address with 0% fee.
 * - `quote()` queries `POST /api/routes/quoteBest` on SOLANA.
 * - `build()` re-quotes, enforces the shown slippage floor, requests `POST /api/routes/swap`,
 *   and extracts a verified single-signer atomic v0 swap via `extractAtomicV0Swap`.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Timers } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { rawToDecimalString } from "../decimal-amount";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { decodeBase64 } from "../instruction";
import { bpsToFraction } from "../lifi/provider";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import {
  ATOMIC_ROUTER_RULES,
  ATOMIC_SWAP_PROGRAMS,
  extractAtomicV0Swap,
  MAX_V0_TX_BYTES,
} from "../v0-extract";
import { parseRubicQuote, parseRubicSwapTx, type RubicParsedQuote } from "./parse";

export const RUBIC_BASE_URL = "https://api-v2.rubic.exchange";
export const RUBIC_REFERRER = "pennysia";
export const RUBIC_INTEGRATOR_ADDRESS = "0xA9801117912b5849867378DabE8e12C725F7bf28";
export const RUBIC_PACE = { intervalMs: 1_000, backOffMs: 10_000 } as const;

export interface RubicOptions {
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly baseUrl?: string;
  readonly referrer?: string;
  readonly integratorAddress?: string;
}

interface RubicPayload {
  readonly provider: "rubic";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is RubicPayload {
  const v = value as Partial<RubicPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "rubic" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

function mapRubicFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function createRubicProvider(options: RubicOptions): Provider {
  const base = (options.baseUrl ?? RUBIC_BASE_URL).replace(/\/+$/, "");
  const referrer = options.referrer ?? RUBIC_REFERRER;
  const integratorAddress = options.integratorAddress ?? RUBIC_INTEGRATOR_ADDRESS;
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const gate: PaceGate = createPaceGate(RUBIC_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  function quoteBody(request: QuoteRequest, sellDecimals: number): Record<string, unknown> {
    return {
      srcTokenAddress: request.sell,
      srcTokenBlockchain: "SOLANA",
      srcTokenAmount: rawToDecimalString(request.amount, sellDecimals),
      dstTokenAddress: request.buy,
      dstTokenBlockchain: "SOLANA",
      referrer,
      integratorAddress,
      slippage: Number.parseFloat(bpsToFraction(request.slippageBps)),
    };
  }

  async function fetchBest(
    request: QuoteRequest,
    sellDecimals: number,
    buyDecimals: number,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    | { ok: true; quote: RubicParsedQuote; startedAt: UnixMs }
    | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: "rubic",
        endpoint: "POST /api/routes/quoteBest",
        url: new URL(`${base}/api/routes/quoteBest`),
        method: "POST",
        body: quoteBody(request, sellDecimals),
        timeoutMs: priority === "build" ? 8_000 : 6_000,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        gate.rateLimited(
          answer.retryAfterMs !== null ? Math.min(answer.retryAfterMs, MAX_BACKOFF_MS) : null,
        );
      }
      return { ok: false, status: mapRubicFailure(answer) };
    }
    const parsed = parseRubicQuote(answer.json, request, buyDecimals);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "rubic", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "rubic",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const sellTok = reviewedToken(request.sell);
      const buyTok = reviewedToken(request.buy);
      if (sellTok === null || buyTok === null) return { ok: false, status: "no_route" };

      const res = await fetchBest(
        request,
        sellTok.decimals,
        buyTok.decimals,
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote",
      );
      if (!res.ok) return res;
      const { quote, startedAt } = res;
      const payload: RubicPayload = { provider: "rubic", request, shownOut: quote.out };
      const providerMin = quote.providerMin ?? floorAfterSlippage(quote.out, request.slippageBps);
      return {
        ok: true,
        quote: {
          provider: "rubic",
          out: quote.out,
          providerMin,
          route: quote.route.hops,
          fees:
            quote.protocolFeeRaw !== null
              ? [
                  thirdPartyFee(
                    { mint: request.sell, raw: quote.protocolFeeRaw },
                    null,
                    "reported",
                    "wallet",
                    true,
                  ),
                ]
              : [],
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
      const sellTok = reviewedToken(request.sell);
      const buyTok = reviewedToken(request.buy);
      if (sellTok === null || buyTok === null) return { ok: false, status: "no_route" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fresh = await fetchBest(
        request,
        sellTok.decimals,
        buyTok.decimals,
        ctx,
        BUILD_MAX_WAIT_MS,
        "build",
      );
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: "rubic", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }

      const swapGate = await gate.acquire(ctx.signal, BUILD_MAX_WAIT_MS, "build");
      if (swapGate !== "go") {
        return { ok: false, status: swapGate === "aborted" ? "timeout" : swapGate };
      }
      const swapRes = await providerCall(
        {
          provider: "rubic",
          endpoint: "POST /api/routes/swap",
          url: new URL(`${base}/api/routes/swap`),
          method: "POST",
          body: {
            ...quoteBody(request, sellTok.decimals),
            id: quote.id,
            fromAddress: accounts.taker,
            receiver: accounts.taker,
          },
          timeoutMs: 8_000,
        },
        { ...ctx, timers: options.timers },
      );
      if (!swapRes.ok) {
        if (swapRes.httpStatus === 429) {
          gate.rateLimited(
            swapRes.retryAfterMs !== null ? Math.min(swapRes.retryAfterMs, MAX_BACKOFF_MS) : null,
          );
        }
        return { ok: false, status: mapRubicFailure(swapRes) };
      }
      const txB64 = parseRubicSwapTx(swapRes.json);
      if (txB64 === null) {
        ctx.log.warn("order.refused", { provider: "rubic", reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const bytes = decodeBase64(txB64, MAX_V0_TX_BYTES);
      if (bytes === null) {
        ctx.log.warn("order.refused", { provider: "rubic", reason: "transaction_encoding" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractAtomicV0Swap(
        bytes,
        accounts,
        options.rpc,
        allowedPrograms,
        quote.protocolFeeRaw !== null
          ? {
              protocolFee: {
                kind: "input_token",
                mint: request.sell,
                maxAmount: quote.protocolFeeRaw,
                baseAmount: request.amount,
              },
            }
          : undefined,
      );
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: "rubic", reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }
      let providerMin = quote.providerMin ?? floorAfterSlippage(quote.out, request.slippageBps);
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
          ...(extracted.extracted.protocolFee !== undefined
            ? { protocolFee: extracted.extracted.protocolFee }
            : {}),
        },
      };
    },
  };
}
