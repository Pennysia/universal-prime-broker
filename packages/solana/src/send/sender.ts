/**
 * Helius Sender (design 5.4): JSON-RPC sendTransaction to the Sender URL, keyless at about
 * 1 request/s per IP, with the same flags as the RPC (skipPreflight true, maxRetries 0). It has
 * its own pacer, and a send that would have to wait is skipped rather than delayed: the RPC
 * path carries the same bytes. The URL may carry a key; only its origin is logged.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { createCaller } from "../rpc/batch";
import { createPacer, type PaceLimits } from "../rpc/pace";
import { sendTransaction } from "../rpc/send";
import { createTransport } from "../rpc/transport";
import type { UpstreamCounters } from "../types";

/** Keyless Sender: 1 request per second per IP; never queue a send behind another. */
export const SENDER_LIMITS: Readonly<PaceLimits> = Object.freeze({
  windowMs: 1_000,
  overall: 1,
  perMethod: 1,
  backOffMs: 5_000,
  maxWaitMs: 0,
});

/** Sender's documented answer time is well under this; a slow send is retried by the settler. */
export const SENDER_TIMEOUT_MS = 8_000;

export interface Sender {
  readonly origin: string;
  /** Returns the transaction's signature; throws ApiError. */
  send(wire: Uint8Array): Promise<string>;
  counters(): Readonly<UpstreamCounters>;
}

export interface SenderOptions {
  url: SecretUrl;
  fetch: FetchFn;
  clock: Clock;
  timers: Timers;
  log: Logger;
}

export function createSender(options: SenderOptions): Sender {
  const transport = createTransport({ ...options, timeoutMs: SENDER_TIMEOUT_MS });
  const pacer = createPacer({
    clock: options.clock,
    timers: options.timers,
    limits: SENDER_LIMITS,
  });
  const caller = createCaller({ transport, pacer });
  return {
    origin: transport.origin,
    send: (wire) => sendTransaction(caller, wire),
    counters: () => caller.counters(),
  };
}
