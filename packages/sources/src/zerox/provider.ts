/**
 * 0x Swap API on Solana (keyed aggregator): quotes and builds both call
 * `POST https://api.0x.org/solana/swap-instructions` with header `0x-api-key`. Visitors without
 * a wallet are quoted for the first reviewed stand-in holding `sell`; build always re-quotes
 * for the real taker and returns its single Settler swap instruction. Always sends SPL mints
 * (`WSOL_MINT` for SOL, never native SOL `So111...111`), serializes `amount_in` from bigint
 * digits without passing through `Number`, and parses 200 JSON responses via `parseZeroxText`
 * (`@upb/solana/json` source digits) so amounts above `2^53 - 1` stay exact.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, U64_MAX, type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import {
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
import { type ZeroxHttpFailure, zeroxBackOffMs, zeroxFailure } from "./errors";
import { parseZeroxText, type ZeroxBuild } from "./parse";
import { ZEROX_BASE_URL, ZEROX_RESERVE_BYTES } from "./program";

/** 0x Pro plan allows 25 RPS; pace at 20 RPS (50 ms) with 10 s default back-off on 429. */
export const ZEROX_PACE: Readonly<PaceLimits> = { intervalMs: 50, backOffMs: 10_000 };

export interface ZeroxOptions {
  key: Secret;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
  limits?: PaceLimits;
}

interface ZeroxPayload {
  provider: "zerox";
  request: QuoteRequest;
  shownOut?: Raw;
}

function isPayload(value: unknown): value is ZeroxPayload {
  const v = value as Partial<ZeroxPayload> | null;
  return typeof v === "object" && v !== null && v.provider === "zerox" && v.request !== undefined;
}

/** Auth headers for 0x Solana Swap API (`0x-api-key` only; Solana uses no `0x-version`). */
export function zeroxHeaders(key: Secret): Readonly<Record<string, string>> {
  return { "0x-api-key": key.reveal() };
}

/**
 * Builds the `POST /solana/swap-instructions` JSON body with `amount_in` written directly from
 * bigint digits (never via `Number`), SPL mints only (`WSOL_MINT` for SOL), v0 reservation, and
 * no fee, surplus, recipient or sponsor parameters.
 */
export function zeroxRequestBody(request: QuoteRequest, taker: Address): string {
  if (request.amount <= 0n || request.amount > U64_MAX) {
    throw new RangeError("zerox: amount out of u64 range");
  }
  const rest = JSON.stringify({
    taker,
    token_in: request.sell,
    token_out: request.buy,
    slippage_bps: request.slippageBps,
    transaction_version: "v0",
    reserve_transaction_bytes: ZEROX_RESERVE_BYTES,
  });
  return `{"amount_in":${request.amount.toString()},${rest.slice(1)}`;
}

export function zeroxEndpointUrl(base: string): URL {
  return new URL(`${base.replace(/\/+$/, "")}/swap-instructions`);
}

type PostAnswer = { ok: true; text: string; startedAt: UnixMs } | ZeroxHttpFailure;

function tryJson(text: string | null): unknown {
  if (text === null || text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Exact-text POST for 0x: reuses `http-source` caps, timeout, redirect refusal and logging
 * without passing the request body or 200 response text through `JSON.stringify`/`JSON.parse`.
 */
async function postZerox(
  url: URL,
  body: string,
  headers: Readonly<Record<string, string>>,
  ctx: ProviderContext,
  timers: Timers | null,
): Promise<PostAnswer> {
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

  const done = (answer: PostAnswer, httpStatus: number | null): PostAnswer => {
    if (timer !== null) timers?.clearTimeout(timer);
    ctx.signal.removeEventListener("abort", onAbort);
    ctx.log[answer.ok ? "debug" : "warn"]("upstream.call", {
      host: url.host,
      provider: "zerox",
      endpoint: "POST /solana/swap-instructions",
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
  ): PostAnswer =>
    done(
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
  const aborted = (): ProviderFailure =>
    timedOut || ctx.signal.aborted ? "timeout" : "unavailable";

  if (controller.signal.aborted) return fail("timeout", null);
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...headers,
      },
      body,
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
  if (response.status !== 200) {
    const retryAfterMs =
      response.status === 429
        ? parseRetryAfter(response.headers.get("retry-after"), ctx.clock.now())
        : null;
    return fail(statusFor(response.status), response.status, {
      body: tryJson(text),
      retryAfterMs,
      headers: response.headers,
    });
  }
  if (text === null || text === "") {
    return fail("invalid_response", 200, { headers: response.headers });
  }
  return done({ ok: true, text, startedAt }, 200);
}

type Called =
  | { ok: true; build: ZeroxBuild; startedAt: UnixMs; source: Address; destination: Address }
  | { ok: false; status: ProviderFailure };

export function createZeroxProvider(options: ZeroxOptions): Provider {
  const url = zeroxEndpointUrl(options.baseUrl ?? ZEROX_BASE_URL);
  const gate: PaceGate = createPaceGate(options.limits ?? ZEROX_PACE, {
    clock: options.clock,
    timers: options.timers,
  });
  const headers = zeroxHeaders(options.key);

  async function call(
    request: QuoteRequest,
    taker: Wallet,
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<Called> {
    const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
    if (accounts === null) return { ok: false, status: "unavailable" };
    let body: string;
    try {
      body = zeroxRequestBody(request, accounts.taker);
    } catch {
      return { ok: false, status: "invalid_response" };
    }
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const answer = await postZerox(url, body, headers, ctx, options.timers);
    if (!answer.ok) {
      if (answer.httpStatus === 429) gate.rateLimited(zeroxBackOffMs(answer, ctx.clock.now()));
      return { ok: false, status: zeroxFailure(answer) };
    }
    const parsed = parseZeroxText(answer.text, request, accounts);
    if (!parsed.ok) {
      ctx.log.warn("quote.refused", { provider: "zerox", reason: parsed.reason });
      return { ok: false, status: parsed.status };
    }
    return { ok: true, build: parsed.build, startedAt: answer.startedAt, ...accounts };
  }

  return {
    id: "zerox",
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const taker = request.taker ?? (standInsFor(request.sell)[0] as Wallet | undefined);
      if (taker === undefined) return { ok: false, status: "needs_wallet" };
      const result = await call(request, taker, ctx, QUOTE_MAX_WAIT_MS);
      if (!result.ok) return result;
      const { build } = result;
      const payload: ZeroxPayload = { provider: "zerox", request, shownOut: build.out };
      return {
        ok: true,
        quote: {
          provider: "zerox",
          out: build.out,
          providerMin: build.providerMin,
          route: build.route,
          fees: [],
          providerImpactPct: null,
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
          ctx.log.warn("order.refused", { provider: "zerox", reason: "worse_than_shown" });
          return { ok: false, status: "no_route" };
        }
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
