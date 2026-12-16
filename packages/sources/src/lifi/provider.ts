/**
 * LI.FI Solana swap meta-aggregator provider (`GET https://li.quest/v1/quote`, lifi/NOTES.md):
 * - `quote()` fetches an indicative Solana v0 quote (keyless or keyed via `x-lifi-api-key`).
 * - `build()` re-fetches with `fromAddress=taker`, enforces the shown slippage floor, decodes
 *   `transactionRequest.data`, and extracts a verified single-signer atomic swap via
 *   `extractAtomicV0Swap`.
 */
import { type Address, address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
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
import { type LifiParsedQuote, parseLifiQuote } from "./parse";

export const LIFI_BASE_URL = "https://li.quest";
/** LI.FI Solana readonly deadline-check program (0 signers, 0 writable accounts, verified 2026-12-14). */
export const LIFI_DEADLINE_GUARD: Address = address("3i5JeuZuUxeKtVysUnwQNGerJP2bSMX9fTFfS4Nxe3Br");
const LIFI_READONLY_DISCARD: ReadonlySet<Address> = new Set([LIFI_DEADLINE_GUARD]);
/** Non-system Solana address used for indicative quotes when no wallet is connected. */
export const LIFI_INDICATIVE_TAKER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
export const LIFI_PACE_KEYLESS = { intervalMs: 1_000, backOffMs: 10_000 } as const;
/** Keyed tier paced at <= ~92 RPM (650 ms) to stay safely inside 100 RPM API-key quotas. */
export const LIFI_PACE_KEYED = { intervalMs: 650, backOffMs: 10_000 } as const;

export interface LifiOptions {
  readonly key?: Secret | null;
  readonly clock: Clock;
  readonly timers: Timers | null;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly baseUrl?: string;
}

interface LifiPayload {
  readonly provider: "lifi";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is LifiPayload {
  const v = value as Partial<LifiPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "lifi" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

/** Pure bigint bps -> decimal fraction string (e.g. 50 -> "0.005"), zero float drift. */
export function bpsToFraction(bps: number): string {
  const n = BigInt(Math.max(0, Math.trunc(bps)));
  const whole = n / 10_000n;
  const frac = (n % 10_000n).toString().padStart(4, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

export function lifiQuoteUrl(base: string, request: QuoteRequest, fromAddress: string): URL {
  const url = new URL(`${base.replace(/\/+$/, "")}/v1/quote`);
  url.searchParams.set("fromChain", "SOL");
  url.searchParams.set("toChain", "SOL");
  url.searchParams.set("fromToken", request.sell);
  url.searchParams.set("toToken", request.buy);
  url.searchParams.set("fromAmount", request.amount.toString());
  url.searchParams.set("fromAddress", fromAddress);
  url.searchParams.set("slippage", bpsToFraction(request.slippageBps));
  url.searchParams.set("svmTransactionVersion", "0");
  return url;
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

function mapLifiFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404) return "no_route";
  return answer.status;
}

export function createLifiProvider(options: LifiOptions): Provider {
  const base = options.baseUrl ?? LIFI_BASE_URL;
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const key = options.key ?? null;
  const pace = key !== null ? LIFI_PACE_KEYED : LIFI_PACE_KEYLESS;
  const gate: PaceGate = createPaceGate(pace, { clock: options.clock, timers: options.timers });
  const headers: Record<string, string> = key !== null ? { "x-lifi-api-key": key.reveal() } : {};

  async function fetchQuote(
    request: QuoteRequest,
    fromAddress: string,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; quote: LifiParsedQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: "lifi",
        endpoint: "GET /v1/quote",
        url: lifiQuoteUrl(base, request, fromAddress),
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
      return { ok: false, status: mapLifiFailure(answer) };
    }
    const parsed = parseLifiQuote(answer.json, request);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "lifi", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "lifi",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const fromAddress = request.taker ?? LIFI_INDICATIVE_TAKER;
      const res = await fetchQuote(request, fromAddress, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!res.ok) return res;
      const { quote, startedAt } = res;
      const payload: LifiPayload = { provider: "lifi", request, shownOut: quote.out };
      const providerMin = quote.providerMin ?? floorAfterSlippage(quote.out, request.slippageBps);
      return {
        ok: true,
        quote: {
          provider: "lifi",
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

      const fresh = await fetchQuote(
        request,
        accounts.taker as Address,
        ctx,
        BUILD_MAX_WAIT_MS,
        "build",
      );
      if (!fresh.ok) return fresh;
      const { quote } = fresh;
      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: "lifi", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }
      if (quote.txBase64 === null) {
        ctx.log.warn("order.refused", { provider: "lifi", reason: "missing_transaction" });
        return { ok: false, status: "invalid_response" };
      }
      const bytes = decodeBase64(quote.txBase64, MAX_V0_TX_BYTES);
      if (bytes === null) {
        ctx.log.warn("order.refused", { provider: "lifi", reason: "transaction_encoding" });
        return { ok: false, status: "invalid_response" };
      }
      const extracted = await extractAtomicV0Swap(bytes, accounts, options.rpc, allowedPrograms, {
        discardReadonlyPrograms: LIFI_READONLY_DISCARD,
        discardSwapRefAtas: true,
        ...(quote.protocolFeeRaw !== null
          ? {
              protocolFee: {
                kind: "input_token" as const,
                mint: request.sell,
                maxAmount: quote.protocolFeeRaw,
                baseAmount: request.amount,
              },
            }
          : {}),
      });
      if (!extracted.ok) {
        ctx.log.warn("order.refused", { provider: "lifi", reason: extracted.reason });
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
