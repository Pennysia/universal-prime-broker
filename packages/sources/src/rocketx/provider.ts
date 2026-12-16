/**
 * RocketX Solana DEX aggregator provider (`GET /v1/quotation`, `POST /v1/swap`, rocketx/NOTES.md):
 * - Keyed via `ROCKETX_API_KEY` (`x-api-key` header).
 * - Filters strictly to on-chain DEX quotes (`exchange_type === "DEX"`, `fee: 0`); CEX and
 *   deposit-address privacy routes are never quoted or executed.
 * - `build()` re-quotes, enforces the shown slippage floor, builds the Solana DEX transaction,
 *   and extracts a verified single-signer atomic v0 swap via `extractAtomicV0Swap`.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { bpsToPercentString, rawToDecimalString } from "../decimal-amount";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { decodeBase64 } from "../instruction";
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
import { parseRocketxQuotation, parseRocketxSwapTx, type RocketxParsedQuote } from "./parse";

export const ROCKETX_BASE_URL = "https://api.rocketx.exchange";
export const ROCKETX_PACE = { intervalMs: 1_000, backOffMs: 10_000 } as const;

export interface RocketxOptions {
  readonly key: Secret;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly baseUrl?: string;
}

interface RocketxPayload {
  readonly provider: "rocketx";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is RocketxPayload {
  const v = value as Partial<RocketxPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "rocketx" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

/** RocketX uses the literal string `"undefined"` for native SOL and the mint address for SPLs. */
export function rocketxTokenParam(mint: Mint): string {
  return mint === WSOL_MINT ? "undefined" : mint;
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

function mapRocketxFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function createRocketxProvider(options: RocketxOptions): Provider {
  const base = (options.baseUrl ?? ROCKETX_BASE_URL).replace(/\/+$/, "");
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const gate: PaceGate = createPaceGate(ROCKETX_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers: Record<string, string> = { "x-api-key": options.key.reveal() };

  async function fetchDexQuote(
    request: QuoteRequest,
    sellDecimals: number,
    buyDecimals: number,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    | { ok: true; quote: RocketxParsedQuote; startedAt: UnixMs }
    | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const url = new URL(`${base}/v1/quotation`);
    url.searchParams.set("fromToken", rocketxTokenParam(request.sell));
    url.searchParams.set("fromNetwork", "solana");
    url.searchParams.set("toToken", rocketxTokenParam(request.buy));
    url.searchParams.set("toNetwork", "solana");
    url.searchParams.set("amount", rawToDecimalString(request.amount, sellDecimals));
    url.searchParams.set("slippage", bpsToPercentString(request.slippageBps));

    const answer = await providerCall(
      {
        provider: "rocketx",
        endpoint: "GET /v1/quotation",
        url,
        method: "GET",
        headers,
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
      return { ok: false, status: mapRocketxFailure(answer) };
    }
    const parsed = parseRocketxQuotation(answer.json, request, buyDecimals, sellDecimals);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "rocketx", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "rocketx",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const sellTok = reviewedToken(request.sell);
      const buyTok = reviewedToken(request.buy);
      if (sellTok === null || buyTok === null) return { ok: false, status: "no_route" };

      const res = await fetchDexQuote(
        request,
        sellTok.decimals,
        buyTok.decimals,
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote",
      );
      if (!res.ok) return res;
      const { quote, startedAt } = res;
      const payload: RocketxPayload = { provider: "rocketx", request, shownOut: quote.out };
      const providerMin = floorAfterSlippage(quote.out, request.slippageBps);
      return {
        ok: true,
        quote: {
          provider: "rocketx",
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

      const fresh = await fetchDexQuote(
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
        ctx.log.warn("order.refused", { provider: "rocketx", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }

      const swapGate = await gate.acquire(ctx.signal, BUILD_MAX_WAIT_MS, "build");
      if (swapGate !== "go") {
        return { ok: false, status: swapGate === "aborted" ? "timeout" : swapGate };
      }
      const swapRes = await providerCall(
        {
          provider: "rocketx",
          endpoint: "POST /v1/swap",
          url: new URL(`${base}/v1/swap`),
          method: "POST",
          headers,
          body: {
            fromTokenId: quote.fromTokenId,
            toTokenId: quote.toTokenId,
            userAddress: accounts.taker,
            destinationAddress: accounts.taker,
            disableEstimate: true,
            fee: 0,
            amount: rawToDecimalString(request.amount, sellTok.decimals),
            slippage: bpsToPercentString(request.slippageBps),
          },
          timeoutMs: 10_000,
        },
        { ...ctx, timers: options.timers },
      );
      if (!swapRes.ok) {
        if (swapRes.httpStatus === 429) {
          gate.rateLimited(
            swapRes.retryAfterMs !== null ? Math.min(swapRes.retryAfterMs, MAX_BACKOFF_MS) : null,
          );
        }
        return { ok: false, status: mapRocketxFailure(swapRes) };
      }
      const txB64 = parseRocketxSwapTx(swapRes.json);
      if (txB64 === null) {
        ctx.log.warn("order.refused", { provider: "rocketx", reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const bytes = decodeBase64(txB64, MAX_V0_TX_BYTES);
      if (bytes === null) {
        ctx.log.warn("order.refused", { provider: "rocketx", reason: "transaction_encoding" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractAtomicV0Swap(bytes, accounts, options.rpc, allowedPrograms);
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: "rocketx", reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }
      let providerMin = floorAfterSlippage(quote.out, request.slippageBps);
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
