/**
 * Relay.link Solana intent/solver liquidity provider (relay/NOTES.md):
 * - `quote()` calls `POST /quote` (using a fixed indicative user pubkey when `taker === null`).
 * - `build()` re-calls `POST /quote` with `user: taker` and `slippageTolerance`, enforces the
 *   shown slippage floor, and extracts the single allowlisted swap instruction from either
 *   `steps[0].items[0].data.instructions` (plus ALTs) or the base64 v0 `data.transaction` fallback.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { thirdPartyFee } from "@upb/core/fees";
import type { Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, type ProviderFailure, providerCall } from "../http-source";
import { decodeBase64 } from "../instruction";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  MAX_BACKOFF_MS,
  type PaceGate,
  type PaceLimits,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import {
  ATOMIC_ROUTER_RULES,
  ATOMIC_SWAP_PROGRAMS,
  extractAtomicV0Swap,
  MAX_V0_TX_BYTES,
} from "../v0-extract";
import { extractRelaySwap } from "./extract";
import {
  parseRelayQuote,
  RELAY_BASE_URL,
  RELAY_INDICATIVE_USER,
  RELAY_NATIVE_SOL,
  RELAY_SOLANA_CHAIN_ID,
  type RelayQuote,
} from "./parse";

export const RELAY_KEYLESS_PACE: Readonly<PaceLimits> = { intervalMs: 1_250, backOffMs: 10_000 };
/** Relay `/quote/*` app tier allows 50 req/min (1 req / 1,200 ms); pace at 1,250 ms (~48 RPM). */
export const RELAY_KEYED_PACE: Readonly<PaceLimits> = { intervalMs: 1_250, backOffMs: 10_000 };

export interface RelayOptions {
  key: Secret | null;
  clock: Clock;
  timers: Timers | null;
  rpc: Pick<Rpc, "getMultipleAccounts">;
  rules?: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface RelayPayload {
  readonly provider: "relay";
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is RelayPayload {
  const v = value as Partial<RelayPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "relay" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type FailedAnswer = Extract<HttpAnswer, { ok: false }>;

export function relayToken(mint: Mint): string {
  return mint === WSOL_MINT ? RELAY_NATIVE_SOL : mint;
}

export function relayQuoteUrl(base: string): URL {
  const trimmed = base.replace(/\/+$/, "");
  return new URL(`${trimmed}/quote`);
}

export function relayQuoteBody(
  request: QuoteRequest,
  user: string,
): Record<string, string | number> {
  return {
    user,
    originChainId: RELAY_SOLANA_CHAIN_ID,
    destinationChainId: RELAY_SOLANA_CHAIN_ID,
    originCurrency: relayToken(request.sell),
    destinationCurrency: relayToken(request.buy),
    amount: request.amount.toString(),
    tradeType: "EXACT_INPUT",
    slippageTolerance: String(request.slippageBps),
  };
}

export function relayFailure(answer: FailedAnswer): ProviderFailure {
  if (answer.httpStatus === 400 || answer.httpStatus === 404 || answer.httpStatus === 422) {
    return "no_route";
  }
  return answer.status;
}

export function createRelayProvider(options: RelayOptions): Provider {
  const base = options.baseUrl ?? RELAY_BASE_URL;
  const rules = options.rules ?? ATOMIC_ROUTER_RULES;
  const allowedPrograms: ReadonlySet<Address> =
    options.rules === undefined ? ATOMIC_SWAP_PROGRAMS : new Set(rules.map((r) => r.program));
  const pace = options.key !== null ? RELAY_KEYED_PACE : RELAY_KEYLESS_PACE;
  const gate: PaceGate = createPaceGate(pace, { clock: options.clock, timers: options.timers });
  const headers: Readonly<Record<string, string>> =
    options.key !== null ? { "x-api-key": options.key.reveal() } : {};

  async function fetchQuote(
    request: QuoteRequest,
    user: string,
    ctx: ProviderContext,
    maxWaitMs: number,
    priority: "quote" | "build",
  ): Promise<
    { ok: true; quote: RelayQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs, priority);
    if (outcome !== "go") {
      return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    }
    const answer = await providerCall(
      {
        provider: "relay",
        endpoint: "POST /quote",
        url: relayQuoteUrl(base),
        method: "POST",
        headers,
        body: relayQuoteBody(request, user),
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
      return { ok: false, status: relayFailure(answer) };
    }
    const parsed = parseRelayQuote(answer.json, request, ctx.clock.now());
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "relay", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, quote: parsed.quote, startedAt: answer.startedAt };
  }

  return {
    id: "relay",
    kind: "intent",
    needsKey: false,
    needsWallet: false,
    rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const user = request.taker ?? RELAY_INDICATIVE_USER;
      const result = await fetchQuote(request, user, ctx, QUOTE_MAX_WAIT_MS, "quote");
      if (!result.ok) return result;
      const { quote, startedAt } = result;
      const payload: RelayPayload = { provider: "relay", request, shownOut: quote.out };
      return {
        ok: true,
        quote: {
          provider: "relay",
          out: quote.out,
          providerMin: quote.effectiveMin,
          route: quote.route,
          fees:
            quote.relayerServiceFee !== null
              ? [
                  thirdPartyFee(
                    { mint: WSOL_MINT, raw: quote.relayerServiceFee },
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

      const fresh = await fetchQuote(request, accounts.taker, ctx, BUILD_MAX_WAIT_MS, "build");
      if (!fresh.ok) return fresh;
      const { quote } = fresh;

      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (quote.out < floor) {
        ctx.log.warn("order.refused", { provider: "relay", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }

      let providerMin = quote.effectiveMin;
      if (providerMin < floor) providerMin = floor;

      const feeExpect =
        quote.relayerServiceFee !== null && request.sell === WSOL_MINT
          ? {
              kind: "input_sol" as const,
              mint: WSOL_MINT,
              maxAmount: quote.relayerServiceFee,
              baseAmount: request.amount,
            }
          : undefined;

      if (quote.instructions !== null) {
        const extracted = extractRelaySwap(
          quote.instructions,
          accounts,
          allowedPrograms,
          feeExpect,
        );
        if (!extracted.ok) {
          ctx.log.warn("order.refused", { provider: "relay", reason: extracted.reason });
          return { ok: false, status: extracted.status };
        }
        return {
          ok: true,
          parts: {
            swap: extracted.swap,
            lookupTables: quote.lookupTables,
            quotedOut: quote.out,
            providerMin,
            cuHint: null,
            sourceAccount: accounts.source,
            destinationAccount: accounts.destination,
            ...(extracted.protocolFee !== undefined ? { protocolFee: extracted.protocolFee } : {}),
          },
        };
      }

      if (quote.txBase64 !== null) {
        const bytes = decodeBase64(quote.txBase64, MAX_V0_TX_BYTES);
        if (bytes === null) {
          ctx.log.warn("order.refused", { provider: "relay", reason: "transaction_encoding" });
          return { ok: false, status: "invalid_response" };
        }
        const extracted = await extractAtomicV0Swap(bytes, accounts, options.rpc, allowedPrograms, {
          ...(feeExpect !== undefined ? { protocolFee: feeExpect } : {}),
        });
        if (!extracted.ok) {
          ctx.log.warn("order.refused", { provider: "relay", reason: extracted.reason });
          return { ok: false, status: extracted.status };
        }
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
      }

      ctx.log.warn("order.refused", { provider: "relay", reason: "missing_instructions" });
      return { ok: false, status: "invalid_response" };
    },
  };
}
