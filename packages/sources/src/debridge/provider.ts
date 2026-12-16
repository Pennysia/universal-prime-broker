/**
 * deBridge DLN same-chain Solana intent/liquidity provider (debridge/NOTES.md):
 * - `quote()` calls keyless `GET /v1.0/chain/estimation` (`chainId=7565164`).
 * - `build()` calls keyless `GET /v1.0/chain/transaction` with `tokenOutRecipient=taker` and
 *   `senderAddress=taker`, enforces the shown slippage floor, hex-decodes `tx.data` via
 *   `decodeHexBytes`, and extracts a verified single-signer atomic swap via `extractAtomicV0Swap`.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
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
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import {
  ATOMIC_ROUTER_RULES,
  ATOMIC_SWAP_PROGRAMS,
  decodeHexBytes,
  extractAtomicV0Swap,
  MAX_V0_TX_BYTES,
} from "../v0-extract";
import { type DebridgeParsedQuote, parseDebridgeQuote } from "./parse";

export const DEBRIDGE_BASE_URL = "https://dln.debridge.finance";
export const DEBRIDGE_SOLANA_CHAIN_ID = "7565164";
export const DEBRIDGE_PACE = { intervalMs: 1_000, backOffMs: 10_000 } as const;

export interface DebridgeOptions {
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly baseUrl?: string;
}

interface DebridgePayload {
  readonly provider: "debridge";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is DebridgePayload {
  const v = value as Partial<DebridgePayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "debridge" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

/** Pure bigint bps -> percent string (e.g. 50 -> "0.5", 100 -> "1"), zero float drift. */
export function bpsToPercent(bps: number): string {
  const n = BigInt(Math.max(0, Math.trunc(bps)));
  const whole = n / 100n;
  const frac = (n % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

export function debridgeEstimationUrl(base: string, request: QuoteRequest): URL {
  const url = new URL(`${base.replace(/\/+$/, "")}/v1.0/chain/estimation`);
  url.searchParams.set("chainId", DEBRIDGE_SOLANA_CHAIN_ID);
  url.searchParams.set("tokenIn", request.sell);
  url.searchParams.set("tokenInAmount", request.amount.toString());
  url.searchParams.set("tokenOut", request.buy);
  url.searchParams.set("slippage", bpsToPercent(request.slippageBps));
  return url;
}

export function debridgeTransactionUrl(base: string, request: QuoteRequest, taker: Address): URL {
  const url = new URL(`${base.replace(/\/+$/, "")}/v1.0/chain/transaction`);
  url.searchParams.set("chainId", DEBRIDGE_SOLANA_CHAIN_ID);
  url.searchParams.set("tokenIn", request.sell);
  url.searchParams.set("tokenInAmount", request.amount.toString());
  url.searchParams.set("tokenOut", request.buy);
  url.searchParams.set("tokenOutRecipient", taker);
  url.searchParams.set("senderAddress", taker);
  url.searchParams.set("slippage", bpsToPercent(request.slippageBps));
  return url;
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

function mapDebridgeFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function createDebridgeProvider(options: DebridgeOptions): Provider {
  const base = options.baseUrl ?? DEBRIDGE_BASE_URL;
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const gate: PaceGate = createPaceGate(DEBRIDGE_PACE, {
    clock: options.clock,
    timers: options.timers,
  });

  async function callEndpoint(
    url: URL,
    endpoint: string,
    request: QuoteRequest,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    | { ok: true; quote: DebridgeParsedQuote; startedAt: UnixMs }
    | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: "debridge",
        endpoint,
        url,
        method: "GET",
        headers: {},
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
      return { ok: false, status: mapDebridgeFailure(answer) };
    }
    const parsed = parseDebridgeQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "debridge", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "debridge",
    kind: "intent",
    needsKey: false,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const res = await callEndpoint(
        debridgeEstimationUrl(base, request),
        "GET /v1.0/chain/estimation",
        request,
        ctx,
        QUOTE_MAX_WAIT_MS,
        "quote",
      );
      if (!res.ok) return res;
      const { quote, startedAt } = res;
      const payload: DebridgePayload = { provider: "debridge", request, shownOut: quote.out };
      const providerMin = quote.providerMin ?? floorAfterSlippage(quote.out, request.slippageBps);
      return {
        ok: true,
        quote: {
          provider: "debridge",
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

      const fresh = await callEndpoint(
        debridgeTransactionUrl(base, request, accounts.taker),
        "GET /v1.0/chain/transaction",
        request,
        ctx,
        BUILD_MAX_WAIT_MS,
        "build",
      );
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: "debridge", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      if (quote.txHex === null) {
        ctx.log.warn("order.refused", { provider: "debridge", reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const bytes = decodeHexBytes(quote.txHex, MAX_V0_TX_BYTES);
      if (bytes === null) {
        ctx.log.warn("order.refused", { provider: "debridge", reason: "transaction_encoding" });
        return { ok: false, status: "invalid_response" };
      }
      const feeKind =
        quote.protocolFee === null
          ? null
          : quote.protocolFee.mint === WSOL_MINT && request.sell !== WSOL_MINT
            ? ("input_sol" as const)
            : quote.protocolFee.mint === request.sell
              ? ("input_token" as const)
              : ("output_token" as const);
      const feeExpect =
        quote.protocolFee !== null && quote.protocolFee.raw > 0n && feeKind !== null
          ? {
              kind: feeKind,
              maxAmount: quote.protocolFee.raw,
              mint: quote.protocolFee.mint,
              baseAmount: feeKind === "output_token" ? floor : request.amount,
            }
          : undefined;
      const extracted = await extractAtomicV0Swap(bytes, accounts, options.rpc, allowedPrograms, {
        ...(feeExpect !== undefined ? { protocolFee: feeExpect } : {}),
      });
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: "debridge", reason: extracted.reason });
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
