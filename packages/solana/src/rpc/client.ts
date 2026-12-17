/**
 * The one RPC client (design 2.1 #3, 5.2): JSON-RPC over the injected fetch, paced per URL,
 * every item counted, every failure an ApiError from the closed catalogue. createApp builds it
 * once and hands it to every module.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { sendBundle } from "../send/bundle";
import type { Rpc } from "../types";
import { createCaller } from "./batch";
import { getPriorityFeeEstimate, getRecentPrioritizationFees } from "./fees";
import { createPacer, limitsFor, type PaceLimits, type Pacer, type RpcPriority } from "./pace";
import { createReads } from "./reads";
import { getSignatureStatuses, sendTransaction } from "./send";
import { getSignaturesForAddress } from "./signatures";
import { simulateTransaction } from "./simulate";
import { getTransactions } from "./transactions";
import { createTransport } from "./transport";

export interface RpcOptions {
  url: SecretUrl;
  /** Optional secondary RPC URL retried once when primary returns 429, 5xx, timeout, or unreachable. */
  fallbackUrl?: SecretUrl | null;
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
  /** Default limitsFor(url.origin, rpcRps). */
  limits?: PaceLimits;
  /** Optional paid-tier RPC ceiling in req/s (SOLANA_RPC_RPS) when `limits` is unset. */
  rpcRps?: number | null;
  /** Per request; default 10 s. */
  timeoutMs?: number;
}

/** The Rpc interface plus the reads only diagnostics need. */
export interface RpcClient extends Rpc {
  getSlot(): Promise<bigint>;
}

/** A view of the shared pacer bound to one priority class and scoped 429 back-off. */
function scopedPacer(pacer: Pacer, priority: RpcPriority): Pacer {
  return {
    maxCost: (method) => pacer.maxCost(method, priority),
    acquire: (method, cost, options) => pacer.acquire(method, cost, { ...options, priority }),
    rateLimited: (scope) => pacer.rateLimited(scope ?? { priority }),
  };
}

export function createRpc(options: RpcOptions): RpcClient {
  const { url, fetch, clock, log, timers } = options;
  const transport = createTransport({
    url,
    ...(options.fallbackUrl === undefined ? {} : { fallbackUrl: options.fallbackUrl }),
    fetch,
    clock,
    log,
    timers,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  const limits = options.limits ?? limitsFor(url.origin, options.rpcRps);
  const pacer = createPacer({ clock, timers, limits });
  const interactive = createCaller({ transport, pacer: scopedPacer(pacer, "interactive") });
  const background = createCaller({ transport, pacer: scopedPacer(pacer, "background") });
  const reads = createReads(interactive);
  return {
    getLatestBlockhash: () => reads.getLatestBlockhash(),
    getBlockHeight: () => reads.getBlockHeight(),
    getSlot: () => reads.getSlot(),
    getMultipleAccounts: (addresses) => reads.getMultipleAccounts(addresses),
    getMinimumBalanceForRentExemption: (size) => reads.getMinimumBalanceForRentExemption(size),
    getRecentPrioritizationFees: (addresses) => getRecentPrioritizationFees(interactive, addresses),
    getPriorityFeeEstimate: (addresses, level) =>
      getPriorityFeeEstimate(interactive, addresses, level),
    simulateTransaction: (wire, accounts) => simulateTransaction(interactive, wire, accounts),
    sendTransaction: (wire) => sendTransaction(interactive, wire),
    sendBundle: (wires) => sendBundle(interactive, wires),
    getSignatureStatuses: (signatures) => getSignatureStatuses(interactive, signatures),
    getSignaturesForAddress: (address, page) => getSignaturesForAddress(background, address, page),
    getTransactions: (signatures) => getTransactions(background, signatures),
    counters: () => {
      const a = interactive.counters();
      const b = background.counters();
      return {
        calls: a.calls + b.calls,
        rateLimited: a.rateLimited + b.rateLimited,
        errors: a.errors + b.errors,
      };
    },
  };
}
