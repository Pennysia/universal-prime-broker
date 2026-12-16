/**
 * Jupiter (keyless or keyed): quotes come from `GET /swap/v2/build`, the endpoint we execute
 * (design 3.4). /build needs a taker, so a visitor without a wallet is quoted for a stand-in
 * that holds the sell token; build always re-calls /build with the real taker and returns its
 * one swap instruction (parse.ts). Calls go through the pacing gate (keyless 0.5 req/s).
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { type ProviderFailure, providerCall } from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  JUPITER_KEYED_PACE,
  JUPITER_KEYLESS_PACE,
  type PaceGate,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import { standInsFor } from "../standins/standins";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { jupiterBackOffMs, jupiterFailure } from "./errors";
import { type JupiterBuild, parseJupiterBuild } from "./parse";
import { JUPITER_BASE_URL } from "./program";

/**
 * Route accounts Jupiter may use, so our budget, guards and tip still fit in 1,232 bytes
 * (docs/spikes 2026-12-10: a 40-key route was 1,055 bytes before guards). VERIFY live.
 */
export const JUPITER_MAX_ACCOUNTS = 36;

export interface JupiterOptions {
  key: Secret | null;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

/** What build needs: the request quoted and its shown gross output. Server-only. */
interface JupiterPayload {
  provider: "jupiter";
  request: QuoteRequest;
  shownOut?: Raw;
}

function isPayload(value: unknown): value is JupiterPayload {
  const v = value as Partial<JupiterPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "jupiter" && v.request !== undefined;
}

type Called =
  | { ok: true; build: JupiterBuild; startedAt: UnixMs; source: Address; destination: Address }
  | { ok: false; status: ProviderFailure };

export function buildUrl(
  base: string,
  request: QuoteRequest,
  taker: Address,
  destination: Address,
): URL {
  const url = new URL("/swap/v2/build", base);
  url.search = new URLSearchParams({
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    taker,
    slippageBps: String(request.slippageBps),
    maxAccounts: String(JUPITER_MAX_ACCOUNTS),
    // We wrap and unwrap SOL ourselves around the guards (design 3.5).
    wrapAndUnwrapSol: "false",
    destinationTokenAccount: destination,
  }).toString();
  return url;
}

export function createJupiterProvider(options: JupiterOptions): Provider {
  const base = options.baseUrl ?? JUPITER_BASE_URL;
  const limits = options.key === null ? JUPITER_KEYLESS_PACE : JUPITER_KEYED_PACE;
  const gate: PaceGate = createPaceGate(limits, { clock: options.clock, timers: options.timers });
  const headers = options.key === null ? {} : { "x-api-key": options.key.reveal() };

  /** One paced /build call for `taker`; null taker accounts mean an unreviewed mint. */
  async function call(
    request: QuoteRequest,
    taker: Wallet,
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<Called> {
    const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
    if (accounts === null) return { ok: false, status: "unavailable" };
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const answer = await providerCall(
      {
        provider: "jupiter",
        endpoint: "GET /swap/v2/build",
        url: buildUrl(base, request, accounts.taker, accounts.destination),
        method: "GET",
        headers,
      },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) gate.rateLimited(jupiterBackOffMs(answer, ctx.clock.now()));
      return { ok: false, status: jupiterFailure(answer) };
    }
    const parse = parseJupiterBuild(answer.json, request, accounts);
    if (!parse.ok) {
      ctx.log.warn("quote.refused", { provider: "jupiter", reason: parse.reason });
      return { ok: false, status: parse.status };
    }
    return { ok: true, build: parse.build, startedAt: answer.startedAt, ...accounts };
  }

  return {
    id: "jupiter",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const taker = request.taker ?? (standInsFor(request.sell)[0] as Wallet | undefined);
      if (taker === undefined) return { ok: false, status: "needs_wallet" };
      const result = await call(request, taker, ctx, QUOTE_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { build } = result;
      const payload: JupiterPayload = { provider: "jupiter", request, shownOut: build.out };
      return {
        ok: true,
        quote: {
          provider: "jupiter",
          out: build.out,
          providerMin: build.providerMin,
          route: build.route,
          fees: [],
          providerImpactPct: build.providerImpactPct,
          quotedAt: result.startedAt,
          expiresAt: null,
          routeHash: build.routeHash,
          payload,
        },
      };
    },
    async build(quote, taker, ctx): Promise<BuildResult> {
      if (!isPayload(quote.payload)) return { ok: false, status: "invalid_response" };
      const { request, shownOut } = quote.payload;
      const result = await call(request, taker, ctx, BUILD_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { build } = result;
      let providerMin = build.providerMin;
      if (shownOut !== undefined) {
        const floor = floorAfterSlippage(shownOut, request.slippageBps);
        if (build.out < floor) {
          ctx.log.warn("order.refused", { provider: "jupiter", reason: "worse_than_shown" });
          return { ok: false, status: "no_route" };
        }
        // Lighthouse enforces `floor` on-chain; tiny ticks between quote and build stay valid.
        if (providerMin < floor) providerMin = floor;
      }
      return {
        ok: true,
        parts: {
          swap: build.swap,
          lookupTables: build.lookupTables,
          quotedOut: build.out,
          providerMin,
          cuHint: null,
          sourceAccount: result.source,
          destinationAccount: result.destination,
        },
      };
    },
  };
}
