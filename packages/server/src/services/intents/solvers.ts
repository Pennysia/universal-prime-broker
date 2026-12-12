/**
 * Multi-solver cross-chain & Solana intent router fanning out across Mayan, deBridge DLN,
 * LI.FI, and Relay in parallel with bounded 4.5 s per-solver timeouts and bigint output ranking.
 * Verified live endpoints as of 2026-12-13.
 */
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import {
  findIntentChain,
  type IntentChainConfig,
  type IntentOffer,
  type IntentOutcome,
  type IntentOutcomeStatus,
  type IntentQuoteBook,
  type IntentQuoteRequest,
  type IntentSolverId,
} from "./chains";
import {
  addressForChain,
  buildDebridgeUrl,
  buildLifiUrl,
  buildMayanUrl,
  parseDebridgeIntentQuote,
  parseLifiIntentQuote,
  parseMayanQuote,
  parseRelayIntentQuote,
  RELAY_QUOTE_URL,
} from "./parse";

export const DEFAULT_SOLVER_TIMEOUT_MS = 4_500;

export interface IntentRouterDeps {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly timers?: Timers;
  readonly solverTimeoutMs?: number;
  readonly lifiApiKey?: Secret | null;
  readonly relayApiKey?: Secret | null;
  readonly mayanApiKey?: Secret | null;
}

export interface IntentRouter {
  quote(request: IntentQuoteRequest, signal?: AbortSignal): Promise<IntentQuoteBook>;
}

type HttpOutcome =
  | { readonly ok: true; readonly json: unknown }
  | { readonly ok: false; readonly status: Exclude<IntentOutcomeStatus, "ok"> };

async function fetchJsonBounded(
  deps: IntentRouterDeps,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<HttpOutcome> {
  const controller = new AbortController();
  const signal =
    outerSignal !== undefined
      ? AbortSignal.any([outerSignal, controller.signal])
      : controller.signal;
  let timedOut = false;
  let stdTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let injectedTimer: ReturnType<Timers["setTimeout"]> | null = null;

  try {
    return await new Promise<HttpOutcome>((resolve) => {
      const onTimeout = () => {
        timedOut = true;
        controller.abort();
        resolve({ ok: false, status: "timeout" });
      };
      if (deps.timers !== undefined) {
        injectedTimer = deps.timers.setTimeout(onTimeout, timeoutMs);
      } else {
        stdTimer = globalThis.setTimeout(onTimeout, timeoutMs);
      }
      deps
        .fetchFn(url, { ...init, signal, redirect: "error" })
        .then(async (res): Promise<HttpOutcome> => {
          if (res.status === 429) return { ok: false, status: "rate_limited" };
          if (res.status === 400 || res.status === 404) return { ok: false, status: "no_route" };
          if (!res.ok) return { ok: false, status: "unavailable" };
          const json: unknown = await res.json();
          return { ok: true, json };
        })
        .then(resolve, () => resolve({ ok: false, status: timedOut ? "timeout" : "unavailable" }));
    });
  } finally {
    if (injectedTimer !== null) deps.timers?.clearTimeout(injectedTimer);
    if (stdTimer !== null) globalThis.clearTimeout(stdTimer);
  }
}

interface SolverRun {
  readonly outcome: IntentOutcome;
  readonly offer: IntentOffer | null;
}

async function runSolver(
  solver: IntentSolverId,
  clock: Clock,
  fn: () => Promise<{ status: IntentOutcomeStatus; offer: IntentOffer | null }>,
): Promise<SolverRun> {
  const start = clock.now();
  const res = await fn();
  return {
    outcome: { solver, status: res.status, ms: Math.max(0, clock.now() - start) },
    offer: res.offer,
  };
}

export function createIntentRouter(deps: IntentRouterDeps): IntentRouter {
  const timeoutMs = Math.max(50, deps.solverTimeoutMs ?? DEFAULT_SOLVER_TIMEOUT_MS);

  async function quoteMayan(
    req: IntentQuoteRequest,
    from: IntentChainConfig,
    to: IntentChainConfig,
    signal?: AbortSignal,
  ): Promise<SolverRun> {
    return runSolver("mayan", deps.clock, async () => {
      if (from.id === to.id) return { status: "no_route", offer: null };
      const headers: Record<string, string> = { accept: "application/json" };
      if (deps.mayanApiKey != null) headers["x-api-key"] = deps.mayanApiKey.reveal();
      const res = await fetchJsonBounded(
        deps,
        buildMayanUrl(req, from, to),
        { method: "GET", headers },
        timeoutMs,
        signal,
      );
      if (!res.ok) return { status: res.status, offer: null };
      const offer = parseMayanQuote(res.json, deps.clock.now());
      return offer !== null ? { status: "ok", offer } : { status: "no_route", offer: null };
    });
  }

  async function quoteDebridge(
    req: IntentQuoteRequest,
    from: IntentChainConfig,
    to: IntentChainConfig,
    signal?: AbortSignal,
  ): Promise<SolverRun> {
    return runSolver("debridge", deps.clock, async () => {
      const sameChain = from.id === to.id;
      if (sameChain && from.id !== "solana") return { status: "no_route", offer: null };
      const res = await fetchJsonBounded(
        deps,
        buildDebridgeUrl(req, from, to),
        { method: "GET", headers: { accept: "application/json" } },
        timeoutMs,
        signal,
      );
      if (!res.ok) return { status: res.status, offer: null };
      const offer = parseDebridgeIntentQuote(res.json, sameChain, deps.clock.now());
      return offer !== null ? { status: "ok", offer } : { status: "no_route", offer: null };
    });
  }

  async function quoteLifi(
    req: IntentQuoteRequest,
    from: IntentChainConfig,
    to: IntentChainConfig,
    signal?: AbortSignal,
  ): Promise<SolverRun> {
    return runSolver("lifi", deps.clock, async () => {
      const headers: Record<string, string> = { accept: "application/json" };
      if (deps.lifiApiKey != null) headers["x-lifi-api-key"] = deps.lifiApiKey.reveal();
      const res = await fetchJsonBounded(
        deps,
        buildLifiUrl(req, from, to),
        { method: "GET", headers },
        timeoutMs,
        signal,
      );
      if (!res.ok) return { status: res.status, offer: null };
      const offer = parseLifiIntentQuote(res.json, deps.clock.now());
      return offer !== null ? { status: "ok", offer } : { status: "no_route", offer: null };
    });
  }

  async function quoteRelay(
    req: IntentQuoteRequest,
    from: IntentChainConfig,
    to: IntentChainConfig,
    signal?: AbortSignal,
  ): Promise<SolverRun> {
    return runSolver("relay", deps.clock, async () => {
      const headers: Record<string, string> = {
        accept: "application/json",
        "content-type": "application/json",
      };
      if (deps.relayApiKey != null) headers["x-api-key"] = deps.relayApiKey.reveal();
      const body = JSON.stringify({
        user: addressForChain(from, req.wallet),
        recipient: addressForChain(to, req.wallet),
        originChainId: from.relay,
        destinationChainId: to.relay,
        originCurrency: req.fromToken,
        destinationCurrency: req.toToken,
        amount: req.amount,
        tradeType: "EXACT_INPUT",
        slippageTolerance: String(req.slippageBps),
      });
      const res = await fetchJsonBounded(
        deps,
        RELAY_QUOTE_URL,
        { method: "POST", headers, body },
        timeoutMs,
        signal,
      );
      if (!res.ok) return { status: res.status, offer: null };
      const offer = parseRelayIntentQuote(res.json, deps.clock.now());
      return offer !== null ? { status: "ok", offer } : { status: "no_route", offer: null };
    });
  }

  return {
    async quote(request, signal): Promise<IntentQuoteBook> {
      const from = findIntentChain(request.fromChain);
      const to = findIntentChain(request.toChain);
      if (from === null || to === null) {
        return {
          fromChain: request.fromChain,
          toChain: request.toChain,
          fromToken: request.fromToken,
          toToken: request.toToken,
          amountInRaw: request.amount,
          slippageBps: request.slippageBps,
          offers: [],
          outcomes: [],
          observedAt: deps.clock.now(),
        };
      }
      const runs = await Promise.all([
        quoteMayan(request, from, to, signal),
        quoteDebridge(request, from, to, signal),
        quoteLifi(request, from, to, signal),
        quoteRelay(request, from, to, signal),
      ]);
      const offers = runs
        .map((r) => r.offer)
        .filter((o): o is IntentOffer => o !== null)
        .sort((a, b) => {
          const diff = BigInt(b.amountOutRaw) - BigInt(a.amountOutRaw);
          return diff > 0n ? 1 : diff < 0n ? -1 : 0;
        });
      return {
        fromChain: request.fromChain,
        toChain: request.toChain,
        fromToken: request.fromToken,
        toToken: request.toToken,
        amountInRaw: request.amount,
        slippageBps: request.slippageBps,
        offers,
        outcomes: runs.map((r) => r.outcome),
        observedAt: deps.clock.now(),
      };
    },
  };
}
