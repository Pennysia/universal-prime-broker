/**
 * The one RPC client (design 2.1 #3, 5.2): JSON-RPC over the injected fetch, paced per URL,
 * every item counted, every failure an ApiError from the closed catalogue. createApp builds it
 * once and hands it to every module.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "../types";
import { createCaller } from "./batch";
import { getRecentPrioritizationFees } from "./fees";
import { createPacer, type PaceLimits } from "./pace";
import { createReads } from "./reads";
import { getSignatureStatuses, sendTransaction } from "./send";
import { getSignaturesForAddress } from "./signatures";
import { simulateTransaction } from "./simulate";
import { getTransactions } from "./transactions";
import { createTransport } from "./transport";

export interface RpcOptions {
  url: SecretUrl;
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
  /** Default PUBLIC_RPC_LIMITS; a keyed endpoint may allow more. */
  limits?: PaceLimits;
  /** Per request; default 10 s. */
  timeoutMs?: number;
}

/** The Rpc interface plus the reads only diagnostics need. */
export interface RpcClient extends Rpc {
  getSlot(): Promise<bigint>;
}

export function createRpc(options: RpcOptions): RpcClient {
  const { url, fetch, clock, log, timers } = options;
  const transport = createTransport({
    url,
    fetch,
    clock,
    log,
    timers,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  const pacer = createPacer({
    clock,
    timers,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  const caller = createCaller({ transport, pacer });
  const reads = createReads(caller);
  return {
    getLatestBlockhash: () => reads.getLatestBlockhash(),
    getBlockHeight: () => reads.getBlockHeight(),
    getSlot: () => reads.getSlot(),
    getMultipleAccounts: (addresses) => reads.getMultipleAccounts(addresses),
    getMinimumBalanceForRentExemption: (size) => reads.getMinimumBalanceForRentExemption(size),
    getRecentPrioritizationFees: (addresses) => getRecentPrioritizationFees(caller, addresses),
    simulateTransaction: (wire, accounts) => simulateTransaction(caller, wire, accounts),
    sendTransaction: (wire) => sendTransaction(caller, wire),
    getSignatureStatuses: (signatures) => getSignatureStatuses(caller, signatures),
    getSignaturesForAddress: (address, page) => getSignaturesForAddress(caller, address, page),
    getTransactions: (signatures) => getTransactions(caller, signatures),
    counters: () => caller.counters(),
  };
}
