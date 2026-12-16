/**
 * Rango Exchange Solana swap meta-aggregator (`GET https://api.rango.exchange/basic/*`,
 * rango/NOTES.md):
 * - Keyed via `RANGO_API_KEY` (passed as `apiKey` query param; never logged by `providerCall`).
 * - `quote()` calls `GET /basic/quote` on SOLANA.
 * - `build()` calls `GET /basic/swap`, enforces the shown slippage floor, and extracts a
 *   verified single-signer atomic v0 swap via `extractAtomicV0Swap`.
 */
import { type Address, address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { bpsToPercentString } from "../decimal-amount";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { ATOMIC_ROUTER_RULES, ATOMIC_SWAP_PROGRAMS, extractAtomicV0Swap } from "../v0-extract";
import { parseRangoResponse, type RangoParsedQuote } from "./parse";

export const RANGO_BASE_URL = "https://api.rango.exchange";
export const RANGO_PACE = { intervalMs: 1_000, backOffMs: 10_000 } as const;
/** Rango 0-account tag/memo instruction program (verified live 2026-12-14). */
export const RANGO_TAG_PROGRAM: Address = address("RangohQxaWip6i1twAAnRVLmob9j88fid7sq2DMAATW");
const RANGO_READONLY_DISCARD: ReadonlySet<Address> = new Set([RANGO_TAG_PROGRAM]);

export interface RangoOptions {
  readonly key: Secret;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly baseUrl?: string;
}

interface RangoPayload {
  readonly provider: "rango";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is RangoPayload {
  const v = value as Partial<RangoPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "rango" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

/** Formats a Solana mint as Rango's asset string (`SOLANA.WSOL--...` for wSOL sell/buy so swaps use our guarded wSOL ATA). */
export function rangoAssetId(mint: Mint): string | null {
  if (mint === WSOL_MINT) return `SOLANA.WSOL--${WSOL_MINT}`;
  const token = reviewedToken(mint);
  if (token === null) return null;
  return `SOLANA.${token.symbol}--${mint}`;
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

function mapRangoFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function createRangoProvider(options: RangoOptions): Provider {
  const base = (options.baseUrl ?? RANGO_BASE_URL).replace(/\/+$/, "");
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const gate: PaceGate = createPaceGate(RANGO_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  async function callRango(
    path: "/basic/quote" | "/basic/swap",
    request: QuoteRequest,
    fromAsset: string,
    toAsset: string,
    taker: string | null,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    | { ok: true; quote: RangoParsedQuote; startedAt: UnixMs }
    | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const url = new URL(`${base}${path}`);
    url.searchParams.set("apiKey", options.key.reveal());
    url.searchParams.set("from", fromAsset);
    url.searchParams.set("to", toAsset);
    url.searchParams.set("amount", request.amount.toString());
    url.searchParams.set("slippage", bpsToPercentString(request.slippageBps));
    if (taker !== null) {
      url.searchParams.set("fromAddress", taker);
      url.searchParams.set("toAddress", taker);
      if (path === "/basic/swap") url.searchParams.set("disableEstimate", "true");
    }
    const answer = await providerCall(
      {
        provider: "rango",
        endpoint: `GET ${path}`,
        url,
        method: "GET",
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
      return { ok: false, status: mapRangoFailure(answer) };
    }
    const parsed = parseRangoResponse(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "rango", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "rango",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const fromAsset = rangoAssetId(request.sell);
      const toAsset = rangoAssetId(request.buy);
      if (fromAsset === null || toAsset === null) return { ok: false, status: "no_route" };

      const res = await callRango(
        "/basic/quote",
        request,
        fromAsset,
        toAsset,
        null,
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote",
      );
      if (!res.ok) return res;
      const { quote, startedAt } = res;
      const payload: RangoPayload = { provider: "rango", request, shownOut: quote.out };
      const providerMin = quote.providerMin ?? floorAfterSlippage(quote.out, request.slippageBps);
      return {
        ok: true,
        quote: {
          provider: "rango",
          out: quote.out,
          providerMin,
          route: quote.route.hops,
          fees:
            quote.protocolFee !== null
              ? [
                  thirdPartyFee(
                    { mint: quote.protocolFee.mint, raw: quote.protocolFee.raw },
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
      const fromAsset = rangoAssetId(request.sell);
      const toAsset = rangoAssetId(request.buy);
      if (fromAsset === null || toAsset === null) return { ok: false, status: "no_route" };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fresh = await callRango(
        "/basic/swap",
        request,
        fromAsset,
        toAsset,
        accounts.taker,
        ctx,
        BUILD_MAX_WAIT_MS,
        "build",
      );
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: "rango", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      if (quote.txBytes === null) {
        ctx.log.warn("order.refused", { provider: "rango", reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractAtomicV0Swap(
        quote.txBytes,
        accounts,
        options.rpc,
        allowedPrograms,
        {
          discardReadonlyPrograms: RANGO_READONLY_DISCARD,
          discardSwapRefAtas: true,
          ...(quote.protocolFee !== null
            ? {
                protocolFee: {
                  kind: quote.protocolFee.kind,
                  mint: quote.protocolFee.mint,
                  maxAmount: quote.protocolFee.raw,
                  baseAmount: quote.protocolFee.kind === "input_token" ? request.amount : floor,
                },
              }
            : {}),
        },
      );
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: "rango", reason: extracted.reason });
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
