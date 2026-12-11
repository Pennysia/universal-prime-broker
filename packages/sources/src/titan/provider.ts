/**
 * Titan Developers Portal provider (titan/NOTES.md): quotes and builds from
 * `GET /api/v1/quote/swap` with `x-api-key` and `Accept: application/json`, restricted to
 * `providers=Titan` (Swap V3, v0). Quotes for a visitor without a wallet use a reviewed
 * stand-in with `simulate=false`; build always re-quotes for the real taker and hands the
 * composer one SwapRouteV3 instruction. Reads JSON text through `@upb/solana/json` so u64
 * numbers above 2^53 never pass through `Number`.
 */
import type { Address } from "@solana/kit";
import { type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import { WSOL_MINT } from "@upb/solana/constants";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import {
  type HttpAnswer,
  MAX_PROVIDER_BODY_BYTES,
  PROVIDER_TIMEOUT_MS,
  type ProviderFailure,
  parseRetryAfter,
  readCapped,
  statusFor,
} from "../http-source";
import {
  BUILD_MAX_WAIT_MS,
  createPaceGate,
  type PaceGate,
  type PaceLimits,
  QUOTE_MAX_WAIT_MS,
} from "../pace";
import { standInsFor } from "../standins/standins";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { titanBackOffMs, titanFailure } from "./errors";
import { parseTitanJson, parseTitanSwap, type TitanBuild } from "./parse";
import { TITAN_BASE_URL, TITAN_PACE, TITAN_SIZE_CONSTRAINT } from "./program";

export interface TitanOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
  pace?: PaceLimits;
}

interface TitanPayload {
  provider: "titan";
  request: QuoteRequest;
}

function isPayload(value: unknown): value is TitanPayload {
  const v = value as Partial<TitanPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "titan" && v.request !== undefined;
}

export function titanSwapUrl(
  base: string,
  request: QuoteRequest,
  taker: Address,
  mode: "quote" | "build",
): URL {
  const url = new URL("/api/v1/quote/swap", base);
  const params: Record<string, string> = {
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    userPublicKey: taker,
    slippageBps: String(request.slippageBps),
    providers: "Titan",
    numQuotes: "1",
    titanSwapVersion: "3",
    transactionFormat: "0",
    sizeConstraint: String(TITAN_SIZE_CONSTRAINT),
  };
  if (request.buy === WSOL_MINT) params["outputWsol"] = "true";
  if (mode === "quote") params["simulate"] = "false";
  url.search = new URLSearchParams(params).toString();
  return url;
}

/** Exact-JSON GET reusing http-source's cap, timeout, Retry-After and logging rules. */
async function titanCall(
  url: URL,
  headers: Readonly<Record<string, string>>,
  ctx: ProviderContext,
  timers: Timers | null,
): Promise<HttpAnswer> {
  const startedAt = unixMs(ctx.clock.now());
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (ctx.signal.aborted) controller.abort();
  else ctx.signal.addEventListener("abort", onAbort, { once: true });
  const timer =
    timers === null
      ? null
      : timers.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, PROVIDER_TIMEOUT_MS);

  const finish = (answer: HttpAnswer, httpStatus: number | null): HttpAnswer => {
    if (timer !== null) timers?.clearTimeout(timer);
    ctx.signal.removeEventListener("abort", onAbort);
    ctx.log[answer.ok ? "debug" : "warn"]("upstream.call", {
      host: url.host,
      provider: "titan",
      endpoint: "GET /api/v1/quote/swap",
      status: httpStatus,
      ms: ctx.clock.now() - startedAt,
      outcome: answer.ok ? "ok" : answer.status,
    });
    return answer;
  };
  const fail = (
    status: ProviderFailure,
    httpStatus: number | null,
    extra: { body?: unknown; retryAfterMs?: number | null; headers?: Headers | null } = {},
  ): HttpAnswer =>
    finish(
      {
        ok: false,
        status,
        startedAt,
        httpStatus,
        body: extra.body ?? null,
        retryAfterMs: extra.retryAfterMs ?? null,
        headers: extra.headers ?? null,
      },
      httpStatus,
    );
  const aborted = () => (timedOut || ctx.signal.aborted ? "timeout" : "unavailable");
  if (controller.signal.aborted) return fail("timeout", null);

  let response: Response;
  try {
    response = await ctx.fetch(url, {
      method: "GET",
      headers,
      redirect: "error",
      signal: controller.signal,
    });
  } catch {
    return fail(aborted(), null);
  }
  let text: string | null;
  try {
    text = await readCapped(response, MAX_PROVIDER_BODY_BYTES);
  } catch {
    return fail(controller.signal.aborted ? aborted() : "invalid_response", response.status);
  }
  const parsed = text === null ? null : parseTitanJson(text);
  if (response.status !== 200) {
    const retryAfterMs =
      response.status === 429
        ? parseRetryAfter(response.headers.get("retry-after"), ctx.clock.now())
        : null;
    return fail(statusFor(response.status), response.status, {
      body: parsed,
      retryAfterMs,
      headers: response.headers,
    });
  }
  if (parsed === null) return fail("invalid_response", 200, { headers: response.headers });
  return finish({ ok: true, json: parsed, startedAt, headers: response.headers }, 200);
}

type Called =
  | { ok: true; build: TitanBuild; startedAt: UnixMs; source: Address; destination: Address }
  | { ok: false; status: ProviderFailure };

export function createTitanProvider(options: TitanOptions): Provider {
  const base = options.baseUrl ?? TITAN_BASE_URL;
  const gate: PaceGate = createPaceGate(options.pace ?? TITAN_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers: Readonly<Record<string, string>> = {
    accept: "application/json",
    "x-api-key": options.key.reveal(),
  };

  async function call(
    request: QuoteRequest,
    taker: Wallet,
    mode: "quote" | "build",
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<Called> {
    const accounts = await takerAccounts(taker, request.sell, request.buy);
    if (accounts === null) return { ok: false, status: "unavailable" };
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const answer = await titanCall(
      titanSwapUrl(base, request, accounts.taker, mode),
      headers,
      ctx,
      options.timers,
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) gate.rateLimited(titanBackOffMs(answer));
      return { ok: false, status: titanFailure(answer) };
    }
    const parsed = parseTitanSwap(answer.json, request, accounts);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "titan", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    if (
      parsed.build.expiresAt !== null &&
      (parsed.build.expiresAt <= ctx.clock.now() || parsed.build.expiresAt < answer.startedAt)
    ) {
      ctx.log.warn("quote.refused", { provider: "titan", reason: "expired" });
      return { ok: false, status: "invalid_response" };
    }
    return { ok: true, build: parsed.build, startedAt: answer.startedAt, ...accounts };
  }

  return {
    id: "titan",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const taker = request.taker ?? (standInsFor(request.sell)[0] as Wallet | undefined);
      if (taker === undefined) return { ok: false, status: "needs_wallet" };
      const result = await call(request, taker, "quote", ctx, QUOTE_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { build } = result;
      const payload: TitanPayload = { provider: "titan", request };
      return {
        ok: true,
        quote: {
          provider: "titan",
          out: build.out,
          providerMin: build.providerMin,
          route: build.route,
          fees: [],
          providerImpactPct: null,
          quotedAt: result.startedAt,
          expiresAt: build.expiresAt,
          routeHash: build.routeHash,
          payload,
        },
      };
    },
    async build(quote, taker, ctx): Promise<BuildResult> {
      if (!isPayload(quote.payload)) return { ok: false, status: "invalid_response" };
      const result = await call(quote.payload.request, taker, "build", ctx, BUILD_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { build } = result;
      return {
        ok: true,
        parts: {
          swap: build.swap,
          lookupTables: build.lookupTables,
          quotedOut: build.out,
          providerMin: build.providerMin,
          cuHint: build.cuHint,
          sourceAccount: result.source,
          destinationAccount: result.destination,
        },
      };
    },
  };
}
