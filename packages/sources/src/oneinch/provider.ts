/**
 * 1inch Fusion provider for Solana (chain 501, oneinch/NOTES.md):
 * - Requires the real taker wallet for quotes (`needsWallet: true` per 1inch commercial terms).
 * - `quote()` calls `GET /quoter/v1.0/501/quote` with Bearer auth, paced at 1 req/s.
 * - `build()` re-quotes for the real taker, calls `POST /quoter/v1.0/501/build?serialize=false`,
 *   isolates and validates the single Fusion `create` instruction (Borsh OrderConfig, escrow PDA,
 *   orderHash, zero fees, single signer), and returns `SwapParts`.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import { type Mint, type Raw, raw, type UnixMs, type Wallet } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { type OneinchQuote, parseOneinchQuote } from "./parse";
import {
  extractOneinchCreate,
  ONEINCH_BASE_URL,
  ONEINCH_BUILD_PATH,
  ONEINCH_NATIVE_SOL,
  ONEINCH_PACE,
  ONEINCH_QUOTE_PATH,
} from "./program";

const ONEINCH_ID = "oneinch" as ProviderId; // Wired into ProviderId union by lead

export interface OneinchOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface OneinchPayload {
  provider: "oneinch";
  request: QuoteRequest;
  shownOut: Raw;
}

function isPayload(value: unknown): value is OneinchPayload {
  const v = value as Partial<OneinchPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "oneinch" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

export function oneinchToken(mint: Mint): string {
  return mint === WSOL_MINT ? ONEINCH_NATIVE_SOL : mint;
}

export function oneinchFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  if (answer.httpStatus === 402) return "unavailable";
  return answer.status;
}

export function oneinchQuoteUrl(base: string, request: QuoteRequest, taker: Address): URL {
  const trimmed = base.replace(/\/+$/, "");
  const url = new URL(`${trimmed}${ONEINCH_QUOTE_PATH}`);
  // Always pass WSOL_MINT for sell (never native SOL) so Fusion locks from our guarded wSOL ATA.
  url.search = new URLSearchParams({
    srcToken: request.sell,
    dstToken: oneinchToken(request.buy),
    amount: request.amount.toString(),
    wallet: taker,
    enableEstimate: "true",
  }).toString();
  return url;
}

export function oneinchBuildUrl(base: string, quoteId: string): URL {
  const trimmed = base.replace(/\/+$/, "");
  const url = new URL(`${trimmed}${ONEINCH_BUILD_PATH}`);
  url.search = new URLSearchParams({ quoteId, serialize: "false" }).toString();
  return url;
}

export function createOneinchProvider(options: OneinchOptions): Provider {
  const base = options.baseUrl ?? ONEINCH_BASE_URL;
  const gate: PaceGate = createPaceGate(ONEINCH_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers = { authorization: `Bearer ${options.key.reveal()}` };

  async function callApi(
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
    call: { endpoint: string; url: URL; method: "GET" | "POST"; body?: unknown },
  ): Promise<
    { ok: true; json: unknown; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      { ...call, provider: ONEINCH_ID, headers, timeoutMs: priority === "build" ? 8_000 : 6_000 },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        gate.rateLimited(
          answer.retryAfterMs !== null ? Math.min(answer.retryAfterMs, MAX_BACKOFF_MS) : null,
        );
      }
      return { ok: false, status: oneinchFailure(answer) };
    }
    return { ok: true, json: answer.json, startedAt: answer.startedAt };
  }

  async function fetchQuote(
    request: QuoteRequest,
    taker: Address,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; quote: OneinchQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const answer = await callApi(ctx, maxWaitMs, priority, {
      endpoint: `GET ${ONEINCH_QUOTE_PATH}`,
      url: oneinchQuoteUrl(base, request, taker),
      method: "GET",
    });
    if (!answer.ok) return answer;
    const parsed = parseOneinchQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: ONEINCH_ID, reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: ONEINCH_ID,
    kind: "rfq",
    needsKey: true,
    needsWallet: true,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      if (request.taker === null) return { ok: false, status: "needs_wallet" };
      const accounts = await takerAccounts(
        request.taker,
        request.sell,
        request.buy,
        ctx.tokenPrograms,
      );
      if (accounts === null) return { ok: false, status: "unavailable" };
      const fresh = await fetchQuote(request, accounts.taker, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!fresh.ok) return fresh;
      const { quote, startedAt } = fresh;
      const payload: OneinchPayload = { provider: "oneinch", request, shownOut: quote.out };
      const feeRaw =
        quote.protocolFeeBps > 0
          ? raw((request.amount * BigInt(Math.round(quote.protocolFeeBps * 10))) / 100_000n)
          : null;
      return {
        ok: true,
        quote: {
          provider: ONEINCH_ID,
          out: quote.out,
          providerMin: quote.providerMin,
          route: quote.route,
          fees:
            feeRaw !== null && feeRaw > 0n
              ? [
                  thirdPartyFee(
                    { mint: request.sell, raw: feeRaw },
                    null,
                    "reported",
                    "wallet",
                    true,
                  ),
                ]
              : [],
          providerImpactPct: quote.providerImpactPct,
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

      const shownFloor = floorAfterSlippage(shownOut, request.slippageBps);
      let minOut = shownFloor;
      if (fresh.quote.providerMin > minOut) minOut = fresh.quote.providerMin;
      if (fresh.quote.out < shownFloor) {
        ctx.log.warn("order.refused", { provider: ONEINCH_ID, reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }

      const built = await callApi(ctx, BUILD_MAX_WAIT_MS, "build", {
        endpoint: `POST ${ONEINCH_BUILD_PATH}`,
        url: oneinchBuildUrl(base, fresh.quote.quoteId),
        method: "POST",
        body: { receiver: accounts.taker, preset: fresh.quote.presetName, priorityFee: "1000" },
      });
      if (!built.ok) return built;

      const extracted = await extractOneinchCreate(built.json, {
        request,
        accounts,
        minOut,
        nowSec: Math.floor(ctx.clock.now() / 1_000),
      });
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: ONEINCH_ID, reason: extracted.reason });
        return { ok: false, status: extracted.status };
      }

      return {
        ok: true,
        parts: {
          swap: extracted.swap,
          lookupTables: [],
          quotedOut: fresh.quote.out,
          providerMin: extracted.order.minDstAmount as Raw,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
          settlement: {
            kind: "escrow",
            escrowAccount: extracted.escrow,
            escrowSourceAta: extracted.escrowAta,
            orderHash: extracted.orderHashBase58,
            expirationTimeSec: extracted.order.expirationTime,
            dstAssetIsNative: extracted.order.dstAssetIsNative,
          },
        },
      };
    },
  };
}
